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
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import {
  isMain,
  parseFlags,
  PLATFORM_NAMES,
  PLATFORMS,
  privatePaths,
  readJsonl,
  type HandleTraits,
  type HumanLabel,
  type LabeledRecord,
  type PrivatePaths,
  type QueueRecord,
} from './private-data';

/** Hints that come from the engine: shown only on peek. */
const MODEL_HINTS = new Set(['flagged', 'borderline', 'scam-magnet-thread']);
const KEY_LABEL: Record<string, HumanLabel> = { h: 'human', s: 'bot', u: 'uncertain' };

export interface Session {
  paths: PrivatePaths;
  queue: QueueRecord[];
  /** ckey → label, from labeled-2026.jsonl (last decision wins). */
  labeled: Map<string, LabeledRecord>;
  peek: boolean;
}

export function loadSession(paths: PrivatePaths): Session {
  const queue = readJsonl<QueueRecord>(paths.queue);
  const labeled = new Map<string, LabeledRecord>();
  for (const r of readJsonl<LabeledRecord>(paths.labeled)) {
    labeled.delete(r.ckey);
    labeled.set(r.ckey, r);
  }
  return { paths, queue, labeled, peek: false };
}

export const current = (s: Session): QueueRecord | undefined => s.queue.find((q) => !s.labeled.has(q.ckey));

export interface PlatformProgress {
  platform: string;
  done: number;
  total: number;
}

/** Labeled (any label) / labeled + still queued, per platform. */
export function progress(s: Session): PlatformProgress[] {
  const platforms = [...new Set([...PLATFORMS, ...s.queue.map((q) => q.platform)])];
  return platforms
    .map((platform) => {
      const done = [...s.labeled.values()].filter((l) => l.platform === platform).length;
      const left = s.queue.filter((q) => q.platform === platform && !s.labeled.has(q.ckey)).length;
      return { platform, done, total: done + left };
    })
    .filter((p) => p.total > 0);
}

export type KeyResult = 'labeled' | 'undone' | 'peek' | 'quit' | 'ignored' | 'finished';

/** Apply one keystroke. File writes happen here; rendering does not. */
export function applyKey(s: Session, key: string, now = new Date()): KeyResult {
  if (key === 'q' || key === '\u0003') return 'quit';
  if (key === 'v') {
    s.peek = !s.peek;
    return 'peek';
  }
  if (key === 'b') return undoLast(s) ? 'undone' : 'ignored';
  const label = KEY_LABEL[key];
  if (!label) return 'ignored';
  const item = current(s);
  if (!item) return 'finished';
  const record: LabeledRecord = { ...item, label, labeledAt: now.toISOString() };
  appendFileSync(s.paths.labeled, `${JSON.stringify(record)}\n`);
  s.labeled.set(item.ckey, record);
  s.peek = false;
  return current(s) ? 'labeled' : 'finished';
}

/** Remove the last line of labeled-2026.jsonl; that comment becomes current again. */
function undoLast(s: Session): boolean {
  if (!existsSync(s.paths.labeled)) return false;
  const lines = readFileSync(s.paths.labeled, 'utf8').split('\n').filter((l) => l.trim());
  const last = lines.pop();
  if (!last) return false;
  writeFileSync(s.paths.labeled, lines.length ? `${lines.join('\n')}\n` : '');
  const removed = JSON.parse(last) as LabeledRecord;
  s.labeled.delete(removed.ckey);
  // An earlier label of the same comment (relabel) applies again.
  for (const l of lines) {
    const r = JSON.parse(l) as LabeledRecord;
    if (r.ckey === removed.ckey) s.labeled.set(r.ckey, r);
  }
  // Bring it back into the queue if it was labeled from an older queue.
  if (!s.queue.some((q) => q.ckey === removed.ckey)) {
    const { label: _l, labeledAt: _t, ...queued } = removed;
    s.queue.unshift(queued);
  }
  s.peek = false;
  return true;
}

function describeHandle(h: HandleTraits): string {
  const parts = [
    h.defaultHandle ? 'platform-default handle' : 'custom handle',
    h.trailingDigits > 0 ? `${h.trailingDigits} trailing digit${h.trailingDigits === 1 ? '' : 's'}` : 'no trailing digits',
    ...(h.generic ? ['generic (user123)'] : []),
    ...(h.randomHex ? ['random hex'] : []),
    `${h.script} script`,
    `${h.length} chars`,
  ];
  return parts.join(' · ');
}

const DIM = '\x1b[2m';
const BOLD = '\x1b[1m';
const RESET = '\x1b[0m';

export function render(s: Session, color = true): string {
  const c = (code: string, text: string) => (color ? `${code}${text}${RESET}` : text);
  const prog = progress(s);
  const doneAll = prog.reduce((n, p) => n + p.done, 0);
  const totalAll = prog.reduce((n, p) => n + p.total, 0);
  const lines = [
    `${c(BOLD, 'Spambot Guard labeling')}   ${prog.map((p) => `${PLATFORM_NAMES[p.platform] ?? p.platform}: ${p.done}/${p.total}`).join(' | ')}   (${doneAll}/${totalAll})`,
    '─'.repeat(72),
  ];
  const item = current(s);
  if (!item) {
    lines.push('', 'Queue finished. Run `npm run eval:sample` for more, or `npm run eval:split`.', '', c(DIM, 'b undo   q quit'));
    return lines.join('\n');
  }
  const visibleHints = item.stratumHint.filter((h) => !MODEL_HINTS.has(h));
  lines.push(
    `${c(BOLD, PLATFORM_NAMES[item.platform] ?? item.platform)} · stratum: ${item.stratum} · thread ${item.threadId.slice(0, 10)}${item.isReply ? ' · reply' : ''}`,
    ...(item.threadTitle ? [`${c(DIM, 'Thread:')}      ${item.threadTitle}`] : []),
    ...(item.parentText ? [`${c(DIM, 'Replying to:')} ${item.parentText}`] : []),
    `${c(DIM, 'Handle:')}      ${describeHandle(item.handle)}`,
    ...(visibleHints.length ? [`${c(DIM, 'Traits:')}      ${visibleHints.join(', ')}`] : []),
    '',
    c(BOLD, 'Comment:'),
    ...item.text.split('\n').map((l) => `  ${l}`),
    '',
    s.peek
      ? `${c(DIM, 'Engine:')} trust ${item.score} · ${item.level}${item.flags.length ? ` · ${item.flags.join('; ')}` : ' · no flags'}` +
        (item.stratumHint.some((h) => MODEL_HINTS.has(h)) ? ` · hints: ${item.stratumHint.filter((h) => MODEL_HINTS.has(h)).join(', ')}` : '')
      : c(DIM, 'Engine: hidden (v to peek)'),
    '',
    c(DIM, 'h human   s scam/bot   u uncertain   b undo   v peek   q save & quit'),
  );
  return lines.join('\n');
}

function interactive(paths: PrivatePaths): void {
  if (!process.stdin.isTTY) throw new Error('eval:label needs an interactive terminal (stdin is not a TTY)');
  const s = loadSession(paths);
  if (s.queue.length === 0) throw new Error(`${paths.queue} is empty: run \`npm run eval:sample\` first`);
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
        process.stdout.write(`\n\nSaved. ${done} label(s) in ${paths.labeled}. Run \`npm run eval:label\` to resume.\n`);
        return;
      }
    }
    draw();
  });
}

if (isMain(import.meta.url)) {
  try {
    const f = parseFlags(process.argv.slice(2), { dir: 'string' });
    interactive(privatePaths(typeof f.dir === 'string' ? f.dir : undefined));
  } catch (error) {
    process.stderr.write(`label failed: ${(error as Error).message}\n`);
    process.exit(1);
  }
}
