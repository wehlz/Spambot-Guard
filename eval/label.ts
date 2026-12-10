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
 *
 * `b` only undoes a label made in the same mode, never an imported llm_agreed line.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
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
  const { auditReason: _a, ...rest } = item as AuditRecord;
  const record: LabeledRecord = { ...rest, label, labeledAt: now.toISOString(), labelSource: MODE_SOURCE[s.mode] };
  appendFileSync(s.paths.labeled, `${JSON.stringify(record)}\n`);
  s.labeled.set(item.ckey, record);
  s.peek = false;
  return current(s) ? 'labeled' : 'finished';
}

/**
 * Remove the last line of labeled-2026.jsonl if it was made in this mode;
 * that comment becomes current again. Imported llm_agreed lines and labels
 * from another mode are never undone from here.
 */
function undoLast(s: Session): boolean {
  if (!existsSync(s.paths.labeled)) return false;
  const lines = readFileSync(s.paths.labeled, 'utf8').split('\n').filter((l) => l.trim());
  const last = lines[lines.length - 1];
  if (!last) return false;
  const removed = JSON.parse(last) as LabeledRecord;
  if ((removed.labelSource ?? 'human') !== MODE_SOURCE[s.mode]) return false;
  lines.pop();
  writeFileSync(s.paths.labeled, lines.length ? `${lines.join('\n')}\n` : '');
  // An earlier label of the same comment (relabel) applies again.
  s.labeled = labelsByCkey(s.paths.labeled);
  // Bring it back into the queue if it was labeled from an older queue.
  if (!s.queue.some((q) => q.ckey === removed.ckey)) {
    const { label: _l, labeledAt: _t, labelSource: _s, ...queued } = removed;
    s.queue.unshift(queued);
  }
  s.peek = false;
  return true;
}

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

if (isMain(import.meta.url)) {
  try {
    const f = parseFlags(process.argv.slice(2), {
      dir: 'string',
      gold: 'boolean',
      audit: 'boolean',
      'gold-per-platform': 'number',
      'eligible-only': 'boolean',
      'active-first': 'boolean',
    });
    if (f.gold && f.audit) throw new Error('choose one of --gold or --audit');
    const mode: LabelMode = f.gold ? 'gold' : f.audit ? 'audit' : 'default';
    interactive(
      privatePaths(typeof f.dir === 'string' ? f.dir : undefined),
      mode,
      (f['gold-per-platform'] as number | undefined) ?? DEFAULT_GOLD_PER_PLATFORM,
      { eligibleOnly: !!f['eligible-only'], activeFirst: !!f['active-first'] },
    );
  } catch (error) {
    process.stderr.write(`label failed: ${(error as Error).message}\n`);
    process.exit(1);
  }
}
