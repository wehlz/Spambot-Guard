/**
 * `npm run eval:label` — single-keystroke labeling of queue.jsonl.
 *
 *   h  human            s  scam / bot        u  uncertain (skip)
 *   b  undo last label  v  peek at the engine (hidden by default)
 *   q  save & quit (Ctrl+C too); the next run resumes where you stopped
 *
 * Every decision is appended to labeled-2026.jsonl immediately, so nothing
 * is lost on a crash. The engine's score, flags and the model-derived hints
 * (flagged / borderline / scam-magnet thread) stay hidden until you press
 * `v`, and hide again on the next comment: seeing them first anchors the
 * label to the model you are trying to measure. Zero dependencies.
 *
 * Modes (labelSource on every decision):
 *   (default)   the queue, minus gold-reserved comments            → "human"
 *   --gold      only the gold reserve (random stratum, ~55 per site),
 *               strictly blind: no engine, no LLM, `v` disabled     → "human_gold"
 *   --audit     only audit-queue.jsonl (LLM / engine disagreements,
 *               low confidence, spot-checks); `v` shows the LLM's label
 *               and reason and the engine's flags                   → "human_audit"
 *
 * Fast-track filters leave queue.jsonl and saved label records unchanged:
 *   --eligible-only  skip rows that eval:split cannot place in holdout
 *   --active-first   label active rows before random rows
 *   --batch N        triage N blind snippets at a time; escalate only selected rows
 *
 * `b` only undoes a label made in the same mode, never an imported llm_agreed line.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { DEFAULT_GOLD_PER_PLATFORM, ensureGoldReserve, goldKeys, readGoldReserve, type AuditRecord } from './prelabel';
import { holdoutExclusion } from './split';
import {
  describeHandle,
  isHumanVerified,
  isMain,
  labelsByCkey,
  parseFlags,
  PLATFORM_NAMES,
  PLATFORMS,
  privatePaths,
  readJsonl,
  type HumanLabel,
  type LabeledRecord,
  type LabelSource,
  type PoolRecord,
  type PrivatePaths,
  type QueueRecord,
} from './private-data';

/** Hints that come from the engine: shown only on peek. */
const MODEL_HINTS = new Set(['flagged', 'borderline', 'scam-magnet-thread']);
const KEY_LABEL: Record<string, HumanLabel> = { h: 'human', s: 'bot', u: 'uncertain' };

export type LabelMode = 'default' | 'gold' | 'audit';

export interface LabelOptions {
  /** Only show rows that may enter the frozen holdout when human-labeled. */
  eligibleOnly?: boolean;
  /** Work through the active stratum before the random stratum. */
  activeFirst?: boolean;
}

export const MODE_SOURCE: Record<LabelMode, LabelSource> = { default: 'human', gold: 'human_gold', audit: 'human_audit' };

export interface Session {
  paths: PrivatePaths;
  mode: LabelMode;
  queue: Array<QueueRecord | AuditRecord>;
  /** ckey → label, from labeled-2026.jsonl (last decision wins; humans beat llm_agreed). */
  labeled: Map<string, LabeledRecord>;
  /** Same-thread replies grouped by author, used only as blind labeling context. */
  repliesByAuthorThread: Map<string, PoolRecord[]>;
  options: LabelOptions;
  peek: boolean;
}

const authorThreadKey = (r: Pick<PoolRecord, 'threadId' | 'authorHash'>) => `${r.threadId}\0${r.authorHash}`;

/** Round-robin across platforms, so stopping early leaves every site covered. */
function interleave<T extends { platform: string }>(items: T[]): T[] {
  const by = new Map<string, T[]>();
  for (const it of items) by.set(it.platform, [...(by.get(it.platform) ?? []), it]);
  const lists = [...by.values()];
  const out: T[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) out.push(l[i]!);
  return out;
}

/** Stable fast-track ordering: active rows first, with scam-bearing active rows most useful first. */
export function fastTrackQueue<T extends QueueRecord | AuditRecord>(queue: T[]): T[] {
  const priority = (q: T): number => {
    if (q.stratum !== 'active') return 0;
    const hints = new Set(q.stratumHint);
    return 1 + (hints.has('flagged') ? 2 : 0) + (hints.has('scam-magnet-thread') ? 1 : 0);
  };
  return queue
    .map((q, index) => ({ q, index, priority: priority(q) }))
    .sort((a, b) => b.priority - a.priority || a.index - b.index)
    .map(({ q }) => q);
}

export function loadSession(
  paths: PrivatePaths,
  mode: LabelMode = 'default',
  goldPerPlatform = DEFAULT_GOLD_PER_PLATFORM,
  options: LabelOptions = {},
): Session {
  const labeled = labelsByCkey(paths.labeled);
  const repliesByAuthorThread = new Map<string, PoolRecord[]>();
  for (const r of readJsonl<PoolRecord>(paths.pool)) {
    if (!r.isReply) continue;
    const key = authorThreadKey(r);
    repliesByAuthorThread.set(key, [...(repliesByAuthorThread.get(key) ?? []), r]);
  }
  let queue: Array<QueueRecord | AuditRecord>;
  if (mode === 'audit') {
    queue = readJsonl<AuditRecord>(paths.auditQueue);
  } else if (mode === 'gold') {
    ensureGoldReserve(paths, goldPerPlatform);
    const byKey = new Map<string, QueueRecord>(readJsonl<QueueRecord>(paths.queue).map((q) => [q.ckey, q]));
    for (const l of labeled.values()) if (l.labelSource === 'human_gold' && !byKey.has(l.ckey)) byKey.set(l.ckey, l);
    const reserve = readGoldReserve(paths);
    queue = interleave(
      Object.values(reserve?.ckeys ?? {})
        .flat()
        .map((k) => byKey.get(k))
        .filter((q): q is QueueRecord => !!q),
    );
  } else {
    const gold = goldKeys(paths);
    queue = readJsonl<QueueRecord>(paths.queue).filter((q) => !gold.has(q.ckey));
  }
  if (options.eligibleOnly) queue = queue.filter((q) => holdoutExclusion({ ...q, labelSource: 'human' }) === null);
  if (options.activeFirst) queue = fastTrackQueue(queue);
  return { paths, mode, queue, labeled, repliesByAuthorThread, options, peek: false };
}

/** Other replies made by this comment's author in the same thread. */
export function otherAuthorReplies(s: Session, item: QueueRecord | AuditRecord): PoolRecord[] {
  return (s.repliesByAuthorThread.get(authorThreadKey(item)) ?? []).filter((r) => r.ckey !== item.ckey);
}

/** Still needs a decision in this mode (audit: an llm_agreed label is not a review). */
function needsLabel(s: Session, ckey: string): boolean {
  const l = s.labeled.get(ckey);
  if (!l) return true;
  return s.mode === 'audit' && !isHumanVerified(l);
}

export const current = (s: Session): QueueRecord | AuditRecord | undefined => s.queue.find((q) => needsLabel(s, q.ckey));

/** The next unlabeled rows in queue order. */
export const upcoming = (s: Session, limit: number): Array<QueueRecord | AuditRecord> =>
  s.queue.filter((q) => needsLabel(s, q.ckey)).slice(0, limit);

export interface PlatformProgress {
  platform: string;
  done: number;
  total: number;
}

/** Default mode: labeled (any label) / labeled + still queued. Gold / audit: done / size of that set. */
export function progress(s: Session): PlatformProgress[] {
  const platforms = [...new Set([...PLATFORMS, ...s.queue.map((q) => q.platform)])];
  return platforms
    .map((platform) => {
      const mine = s.queue.filter((q) => q.platform === platform);
      const left = mine.filter((q) => needsLabel(s, q.ckey)).length;
      if (s.mode !== 'default') return { platform, done: mine.length - left, total: mine.length };
      const done = [...s.labeled.values()].filter(
        (l) => l.platform === platform && (!s.options.eligibleOnly || holdoutExclusion(l) === null),
      ).length;
      return { platform, done, total: done + left };
    })
    .filter((p) => p.total > 0);
}

export type KeyResult = 'labeled' | 'undone' | 'peek' | 'quit' | 'ignored' | 'finished';

export interface LabelDecision {
  item: QueueRecord | AuditRecord;
  label: HumanLabel;
}

/** Append ordinary label records in queue format, whether one at a time or as a batch. */
export function saveLabels(s: Session, decisions: LabelDecision[], now = new Date()): LabeledRecord[] {
  const records = decisions.map(({ item, label }) => {
    const { auditReason: _auditReason, ...rest } = item as AuditRecord;
    return { ...rest, label, labeledAt: now.toISOString(), labelSource: MODE_SOURCE[s.mode] } as LabeledRecord;
  });
  if (records.length === 0) return records;
  appendFileSync(s.paths.labeled, records.map((record) => JSON.stringify(record)).join('\n') + '\n');
  for (const record of records) s.labeled.set(record.ckey, record);
  s.peek = false;
  return records;
}

/** Apply one keystroke. File writes happen here; rendering does not. */
export function applyKey(s: Session, key: string, now = new Date()): KeyResult {
  if (key === 'q' || key === '\u0003') return 'quit';
  if (key === 'v') {
    // Gold labels are strictly blind: nothing to peek at.
    if (s.mode === 'gold') return 'ignored';
    s.peek = !s.peek;
    return 'peek';
  }
  if (key === 'b') return undoLast(s) ? 'undone' : 'ignored';
  const label = KEY_LABEL[key];
  if (!label) return 'ignored';
  const item = current(s);
  if (!item) return 'finished';
  saveLabels(s, [{ item, label }], now);
  return current(s) ? 'labeled' : 'finished';
}

/**
 * Remove the last line of labeled-2026.jsonl if it was made in this mode;
 * that comment becomes current again. Imported llm_agreed lines and labels
 * from another mode are never undone from here.
 */
function undoLast(s: Session, count = 1): boolean {
  if (!existsSync(s.paths.labeled)) return false;
  const lines = readFileSync(s.paths.labeled, 'utf8').split('\n').filter((l) => l.trim());
  if (count < 1 || lines.length < count) return false;
  const removed = lines.slice(-count).map((line) => JSON.parse(line) as LabeledRecord);
  if (removed.some((record) => (record.labelSource ?? 'human') !== MODE_SOURCE[s.mode])) return false;
  lines.splice(-count);
  writeFileSync(s.paths.labeled, lines.length ? `${lines.join('\n')}\n` : '');
  // An earlier label of the same comment (relabel) applies again.
  s.labeled = labelsByCkey(s.paths.labeled);
  // Bring it back into the queue if it was labeled from an older queue.
  for (const record of [...removed].reverse()) {
    if (s.queue.some((q) => q.ckey === record.ckey)) continue;
    const { label: _label, labeledAt: _labeledAt, labelSource: _labelSource, ...queued } = record;
    s.queue.unshift(queued);
  }
  s.peek = false;
  return true;
}

/** Undo one saved item or an in-memory batch transaction. */
export const undoSaved = (s: Session, count = 1): boolean => undoLast(s, count);

const DIM = '\x1b[2m';
const BOLD = '\x1b[1m';
const RESET = '\x1b[0m';

const MODE_TITLE: Record<LabelMode, string> = {
  default: 'Spambot Guard labeling',
  gold: 'Spambot Guard GOLD labeling (blind)',
  audit: 'Spambot Guard AUDIT',
};

const FINISHED: Record<LabelMode, string> = {
  default: 'Queue finished. Run `npm run eval:sample` for more, or `npm run eval:split`.',
  gold: 'Gold set finished. Run `npm run eval:prelabel:export` (gold rows go out for kappa), then `npm run eval:kappa` after import.',
  audit: 'Audit queue finished. Import more pre-labels, or run `npm run eval:kappa` / `npm run eval:split`.',
};

function peekLines(s: Session, item: QueueRecord | AuditRecord, c: (code: string, text: string) => string): string[] {
  if (s.mode === 'gold') return [c(DIM, 'Engine & LLM: hidden (gold labels are blind)')];
  if (!s.peek) return [c(DIM, s.mode === 'audit' ? 'Engine & LLM: hidden (v to peek)' : 'Engine: hidden (v to peek)')];
  const out: string[] = [];
  const audit = item as AuditRecord;
  if (s.mode === 'audit' && audit.prelabel) {
    const p = audit.prelabel;
    out.push(`${c(DIM, 'LLM:')}    ${p.label} (${p.confidence}) · ${p.reason}${audit.auditReason ? ` · why audited: ${audit.auditReason}` : ''}`);
  }
  out.push(
    `${c(DIM, 'Engine:')} trust ${item.score} · ${item.level}${item.flags.length ? ` · ${item.flags.join('; ')}` : ' · no flags'}` +
      (item.stratumHint.some((h) => MODEL_HINTS.has(h)) ? ` · hints: ${item.stratumHint.filter((h) => MODEL_HINTS.has(h)).join(', ')}` : ''),
  );
  return out;
}

export function render(s: Session, color = true): string {
  const c = (code: string, text: string) => (color ? `${code}${text}${RESET}` : text);
  const prog = progress(s);
  const doneAll = prog.reduce((n, p) => n + p.done, 0);
  const totalAll = prog.reduce((n, p) => n + p.total, 0);
  const lines = [
    `${c(BOLD, MODE_TITLE[s.mode])}   ${prog.map((p) => `${PLATFORM_NAMES[p.platform] ?? p.platform}: ${p.done}/${p.total}`).join(' | ')}   (${doneAll}/${totalAll})`,
    '─'.repeat(72),
  ];
  const item = current(s);
  if (!item) {
    lines.push('', FINISHED[s.mode], '', c(DIM, 'b undo   q quit'));
    return lines.join('\n');
  }
  const visibleHints = item.stratumHint.filter((h) => !MODEL_HINTS.has(h));
  const authorReplies = otherAuthorReplies(s, item);
  lines.push(
    `${c(BOLD, PLATFORM_NAMES[item.platform] ?? item.platform)} · stratum: ${item.stratum} · thread ${item.threadId.slice(0, 10)}${item.isReply ? ' · reply' : ''}`,
    ...(item.threadTitle ? [`${c(DIM, 'Thread:')}      ${item.threadTitle}`] : []),
    ...(item.parentText ? [`${c(DIM, 'Replying to:')} ${item.parentText}`] : []),
    `${c(DIM, 'Handle:')}      ${describeHandle(item.handle)}`,
    ...(visibleHints.length ? [`${c(DIM, 'Traits:')}      ${visibleHints.join(', ')}`] : []),
    '',
    ...(authorReplies.length
      ? [
          c(DIM, 'Other replies by this author in this thread:'),
          ...authorReplies.flatMap((r) => r.text.split('\n').map((line, i) => `${i === 0 ? '  - ' : '    '}${line}`)),
          '',
        ]
      : []),
    c(BOLD, 'Comment:'),
    ...item.text.split('\n').map((l) => `  ${l}`),
    '',
    ...peekLines(s, item, c),
    '',
    c(DIM, `h human   s scam/bot   u uncertain   b undo${s.mode === 'gold' ? '' : '   v peek'}   q save & quit`),
  );
  return lines.join('\n');
}

const SNIPPET_WIDTH = 64;
const SNIPPET_LINES = 2;

/** Compact whitespace and wrap a blind batch preview without spilling down the terminal. */
export function compactSnippet(text: string, width = SNIPPET_WIDTH, maxLines = SNIPPET_LINES): string[] {
  let remaining = text.replace(/\s+/gu, ' ').trim() || '(empty comment)';
  const lines: string[] = [];
  while (remaining && lines.length < maxLines) {
    if (remaining.length <= width) {
      lines.push(remaining);
      remaining = '';
      break;
    }
    const space = remaining.lastIndexOf(' ', width);
    const cut = space > Math.floor(width / 2) ? space : width;
    lines.push(remaining.slice(0, cut).trimEnd());
    remaining = remaining.slice(cut).trimStart();
  }
  if (remaining && lines.length) lines[lines.length - 1] = `${lines[lines.length - 1]!.slice(0, Math.max(1, width - 1)).trimEnd()}…`;
  return lines;
}

/** Blind multi-item screen: no score, level, flags, hints, or pre-label data. */
export function renderBatch(s: Session, batchSize: number, color = true): string {
  const c = (code: string, text: string) => (color ? `${code}${text}${RESET}` : text);
  const prog = progress(s);
  const doneAll = prog.reduce((n, p) => n + p.done, 0);
  const totalAll = prog.reduce((n, p) => n + p.total, 0);
  const items = upcoming(s, batchSize);
  const lines = [
    `${c(BOLD, `${MODE_TITLE[s.mode]} — batch ${batchSize}`)}   ${prog.map((p) => `${PLATFORM_NAMES[p.platform] ?? p.platform}: ${p.done}/${p.total}`).join(' | ')}   (${doneAll}/${totalAll})`,
    '─'.repeat(72),
  ];
  if (items.length === 0) {
    lines.push('', FINISHED[s.mode], '', c(DIM, 'b undo   q quit'));
    return lines.join('\n');
  }
  for (const [index, item] of items.entries()) {
    const replyCount = (s.repliesByAuthorThread.get(authorThreadKey(item)) ?? []).length;
    const replyNote = replyCount >= 2 ? c(DIM, ` · author has ${replyCount} replies`) : '';
    lines.push(
      '',
      `${c(BOLD, `${index + 1}.`)} ${PLATFORM_NAMES[item.platform] ?? item.platform} · ${item.stratum}${replyNote}`,
      ...compactSnippet(item.text).map((line) => `   ${line}`),
    );
  }
  lines.push('', c(DIM, 'Enter all human   <nums> review selected   s <nums> scam selected   b undo   q save & quit'));
  return lines.join('\n');
}

export type BatchCommand =
  | { kind: 'all-human' }
  | { kind: 'review'; indexes: number[] }
  | { kind: 'mark-scam'; indexes: number[] }
  | { kind: 'undo' }
  | { kind: 'quit' }
  | { kind: 'invalid'; message: string };

function batchIndexes(value: string, length: number): number[] | null {
  const parts = value.trim().split(/\s+/u).filter(Boolean);
  if (parts.length === 0 || parts.some((part) => !/^\d+$/u.test(part))) return null;
  const indexes = [...new Set(parts.map(Number))];
  return indexes.every((index) => index >= 1 && index <= length) ? indexes.sort((a, b) => a - b) : null;
}

/** Parse one line from the batch prompt. Exported so the terminal grammar stays unit-tested. */
export function parseBatchCommand(input: string, length: number): BatchCommand {
  const value = input.trim().toLowerCase();
  if (!value) return { kind: 'all-human' };
  if (value === 'b') return { kind: 'undo' };
  if (value === 'q') return { kind: 'quit' };
  const scam = /^s\s+(.+)$/u.exec(value);
  const indexes = batchIndexes(scam?.[1] ?? value, length);
  if (!indexes) return { kind: 'invalid', message: `Enter numbers from 1 to ${length}, s <numbers>, b, or q.` };
  return { kind: scam ? 'mark-scam' : 'review', indexes };
}

function interactive(paths: PrivatePaths, mode: LabelMode, goldPerPlatform: number, options: LabelOptions): void {
  if (!process.stdin.isTTY) throw new Error('eval:label needs an interactive terminal (stdin is not a TTY)');
  const s = loadSession(paths, mode, goldPerPlatform, options);
  if (s.queue.length === 0) {
    throw new Error(
      mode === 'audit'
        ? `${paths.auditQueue} is empty: run \`npm run eval:prelabel:import\` first`
        : `${mode === 'gold' ? 'no gold comments could be reserved' : `${paths.queue} is empty`}: run \`npm run eval:sample\` first`,
    );
  }
  const draw = () => process.stdout.write(`\x1b[2J\x1b[H${render(s)}\n`);
  process.stdin.setRawMode(true);
  process.stdin.setEncoding('utf8');
  process.stdin.resume();
  draw();
  process.stdin.on('data', (data: string) => {
    for (const key of data.toLowerCase()) {
      if (applyKey(s, key) === 'quit') {
        process.stdin.setRawMode(false);
        process.stdin.pause();
        const done = [...s.labeled.values()].length;
        const flags = [
          ...(mode === 'default' ? [] : [`--${mode}`]),
          ...(options.eligibleOnly ? ['--eligible-only'] : []),
          ...(options.activeFirst ? ['--active-first'] : []),
        ];
        const suffix = flags.length ? ` -- ${flags.join(' ')}` : '';
        process.stdout.write(`\n\nSaved. ${done} label(s) in ${paths.labeled}. Run \`npm run eval:label${suffix}\` to resume.\n`);
        return;
      }
    }
    draw();
  });
}

interface BatchAction {
  kind: 'batch' | 'item';
  ckeys: string[];
}

function interactiveBatch(paths: PrivatePaths, mode: LabelMode, goldPerPlatform: number, options: LabelOptions, batchSize: number): void {
  if (!process.stdin.isTTY) throw new Error('eval:label needs an interactive terminal (stdin is not a TTY)');
  const s = loadSession(paths, mode, goldPerPlatform, options);
  if (s.queue.length === 0) {
    throw new Error(
      mode === 'audit'
        ? `${paths.auditQueue} is empty: run \`npm run eval:prelabel:import\` first`
        : `${mode === 'gold' ? 'no gold comments could be reserved' : `${paths.queue} is empty`}: run \`npm run eval:sample\` first`,
    );
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const history: BatchAction[] = [];
  let pending: string[] = [];
  let stopped = false;

  const finish = () => {
    if (stopped) return;
    stopped = true;
    rl.close();
    const done = [...s.labeled.values()].length;
    const flags = [
      ...(mode === 'default' ? [] : [`--${mode}`]),
      ...(options.eligibleOnly ? ['--eligible-only'] : []),
      ...(options.activeFirst ? ['--active-first'] : []),
      `--batch ${batchSize}`,
      `--dir "${paths.dir.replace(/"/gu, '\\"')}"`,
    ];
    process.stdout.write(`\nSaved. ${done} label(s) in ${paths.labeled}. Run \`npm run eval:label -- ${flags.join(' ')}\` to resume.\n`);
  };

  const undo = (): string => {
    const action = history.pop();
    const count = action?.ckeys.length ?? 1;
    if (!undoSaved(s, count)) {
      if (action) history.push(action);
      return 'Nothing from this labeling mode can be undone.';
    }
    if (action?.kind === 'item') {
      const ckey = action.ckeys[0]!;
      pending = [ckey, ...pending.filter((key) => key !== ckey)];
      return 'Undid the last item.';
    }
    pending = [];
    return action ? `Undid ${count} labels from the last batch.` : 'Undid the last item.';
  };

  const clearAndWrite = (screen: string, message?: string) => {
    process.stdout.write(`\x1b[2J\x1b[H${screen}${message ? `\n\n${message}` : ''}\n`);
  };

  const next = (message?: string): void => {
    if (stopped) return;
    while (pending.length && !needsLabel(s, pending[0]!)) pending.shift();
    if (pending.length) {
      const item = current(s);
      if (!item || item.ckey !== pending[0]) {
        pending = [];
        next('The selected items changed; returning to the next batch.');
        return;
      }
      clearAndWrite(render(s), message);
      rl.question('label> ', (answer) => {
        const key = answer.trim().toLowerCase();
        if (key === 'q') return finish();
        if (key === 'b') return next(undo());
        if (key === 'v') {
          const result = applyKey(s, key);
          return next(result === 'ignored' ? 'Peek is disabled in gold mode.' : undefined);
        }
        const label = KEY_LABEL[key];
        if (!label) return next('Use h, s, u, b, v, or q.');
        const saved = saveLabels(s, [{ item, label }]);
        history.push({ kind: 'item', ckeys: saved.map((record) => record.ckey) });
        pending.shift();
        next();
      });
      return;
    }

    const items = upcoming(s, batchSize);
    clearAndWrite(renderBatch(s, batchSize), message);
    rl.question('batch> ', (answer) => {
      const command = parseBatchCommand(answer, items.length);
      if (command.kind === 'quit') return finish();
      if (command.kind === 'undo') return next(undo());
      if (command.kind === 'invalid') return next(command.message);
      if (items.length === 0) return next('Queue finished; use b to undo or q to quit.');

      if (command.kind === 'all-human') {
        const saved = saveLabels(s, items.map((item) => ({ item, label: 'human' })));
        history.push({ kind: 'batch', ckeys: saved.map((record) => record.ckey) });
        return next();
      }

      const selected = new Set(command.indexes.map((index) => index - 1));
      if (command.kind === 'mark-scam') {
        const saved = saveLabels(
          s,
          items.map((item, index) => ({ item, label: selected.has(index) ? 'bot' : 'human' })),
        );
        history.push({ kind: 'batch', ckeys: saved.map((record) => record.ckey) });
        return next();
      }

      const saved = saveLabels(
        s,
        items.filter((_item, index) => !selected.has(index)).map((item) => ({ item, label: 'human' })),
      );
      if (saved.length) history.push({ kind: 'batch', ckeys: saved.map((record) => record.ckey) });
      pending = command.indexes.map((index) => items[index - 1]!.ckey);
      next();
    });
  };

  rl.on('SIGINT', finish);
  next();
}

if (isMain(import.meta.url)) {
  try {
    const f = parseFlags(process.argv.slice(2), {
      dir: 'string',
      gold: 'boolean',
      audit: 'boolean',
      'gold-per-platform': 'number',
      'eligible-only': 'boolean',
      'active-first': 'boolean',
      batch: 'number',
    });
    if (f.gold && f.audit) throw new Error('choose one of --gold or --audit');
    const mode: LabelMode = f.gold ? 'gold' : f.audit ? 'audit' : 'default';
    const paths = privatePaths(typeof f.dir === 'string' ? f.dir : undefined);
    const goldPerPlatform = (f['gold-per-platform'] as number | undefined) ?? DEFAULT_GOLD_PER_PLATFORM;
    const options = { eligibleOnly: !!f['eligible-only'], activeFirst: !!f['active-first'] };
    const batchSize = f.batch as number | undefined;
    if (batchSize !== undefined && (!Number.isInteger(batchSize) || batchSize < 1)) throw new Error('--batch must be a positive integer');
    if (batchSize) interactiveBatch(paths, mode, goldPerPlatform, options, batchSize);
    else interactive(paths, mode, goldPerPlatform, options);
  } catch (error) {
    process.stderr.write(`label failed: ${(error as Error).message}\n`);
    process.exit(1);
  }
}
