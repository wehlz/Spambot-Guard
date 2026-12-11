/**
 * Real-data toolkit (eval/ingest, sample, label, split, run --dataset),
 * exercised end to end on synthetic snapshots in a temp folder. Nothing here
 * touches eval/datasets/private/.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildSnapshot, type ExtractedData } from '../src/core';
import { ingest, looksCapsOrEmoji, looksNonEnglish } from '../eval/ingest';
import {
  applyKey,
  compactSnippet,
  current,
  fastTrackQueue,
  loadSession,
  parseBatchCommand,
  progress,
  render,
  renderBatch,
  saveLabels,
  undoSaved,
  upcoming,
} from '../eval/label';
import {
  authorHashOf,
  handleTraits,
  latestLabels,
  loadSalt,
  privatePaths,
  readJsonl,
  type LabeledRecord,
  type PoolRecord,
  type PrivatePaths,
  type QueueRecord,
  type SplitRecord,
} from '../eval/private-data';
import { evaluatePrivateDataset } from '../eval/private-score';
import { listJsonl, resolveDataset } from '../eval/run';
import { activePriority, buildQueue } from '../eval/sample';
import { buildSplits, resolveTrainThreadSelectors } from '../eval/split';

const HUMAN_LINES = [
  'Great breakdown, the second half really cleared it up for me',
  'I tried this recipe last night and it worked perfectly',
  'Does anyone know which camera lens he is using here?',
  'This aged well, watching again in 2026',
  'The soundtrack in this part is incredible honestly',
  'Thanks for explaining the patch notes so clearly',
  'My dog reacted to the noise at 3:12 lol',
  'Can you do a follow up on the budget build next?',
];
const SCAM = 'Thanks to Mrs Evelyn Hart I made $14,000 in 2 weeks, message her on telegram @evelyn_fx';

function page(platform: string, thread: number, opts: { subject?: string | null; extraScam?: boolean } = {}): ExtractedData[] {
  const comments: ExtractedData[] = HUMAN_LINES.map((content, i) => ({
    username: platform === 'tiktok' ? `user${1029384756 + thread * 100 + i}` : `viewer_${platform}_${thread}_${i}`,
    content: `${content} (#${thread})`,
    platform,
    url: `https://${platform}.example/thread/${thread}`,
    commentId: `c${i}`,
    threadId: `c${i}`,
  }));
  if (opts.extraScam) {
    comments.push({ username: `@shill_${thread}`, content: SCAM, platform, url: 'x', commentId: 'c90', parentId: 'c0', threadId: 'c0' });
  }
  return comments;
}

function writeSnapshot(paths: PrivatePaths, name: string, platform: string, comments: ExtractedData[], subject: string | null, at: string) {
  const snap = buildSnapshot({
    platform,
    url: `https://www.${platform}.example/x`,
    comments,
    primary: { username: `@creator_${platform}`, content: subject, platform, url: 'x' },
    now: new Date(at),
  });
  const file = join(paths.raw, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(snap));
}

let dir: string;
let paths: PrivatePaths;
const PLATFORMS = ['youtube', 'twitter', 'reddit', 'tiktok', 'steam'];

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'sg-private-'));
  paths = privatePaths(dir);
  let n = 0;
  for (const platform of PLATFORMS) {
    for (let t = 0; t < 6; t++) {
      // YouTube pages have no subject text (only the channel), like the real extractor.
      const subject = platform === 'youtube' ? null : `Thread ${t} on ${platform}`;
      writeSnapshot(paths, `${platform}-${t}.json`, platform, page(platform, t, { extraScam: t % 2 === 0 }), subject, `2026-12-0${1 + (n++ % 5)}T10:00:00Z`);
    }
  }
  // A re-export of youtube thread 0 (no subject text, re-sorted, one new comment): same thread.
  const again = [...page('youtube', 0, { extraScam: true })].reverse();
  again.push({ username: 'late_viewer', content: 'Late to this but what a video', platform: 'youtube', url: 'x' });
  writeSnapshot(paths, 'sub/youtube-0-again.json', 'youtube', again, null, '2026-12-05T18:00:00Z');
  writeFileSync(join(paths.raw, 'notes.json'), JSON.stringify({ hello: 'not a snapshot' }));
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('ingest', () => {
  let pool: PoolRecord[];
  beforeAll(() => {
    const summary = ingest(paths);
    expect(summary.skipped).toHaveLength(1);
    pool = readJsonl<PoolRecord>(paths.pool);
  });

  it('creates a local salt once and reuses it', () => {
    const salt = readFileSync(paths.salt, 'utf8').trim();
    expect(salt).toMatch(/^[0-9a-f]{64}$/);
    expect(loadSalt(paths)).toBe(salt);
  });

  it('never writes a real handle into the pool, only a salted hash plus traits', () => {
    const text = readFileSync(paths.pool, 'utf8');
    for (const name of ['viewer_youtube_0_0', 'shill_0', 'user1029384756', 'late_viewer', 'creator_reddit']) {
      expect(text).not.toContain(name);
    }
    const salt = loadSalt(paths);
    expect(pool.some((r) => r.authorHash === authorHashOf(salt, '@shill_0'))).toBe(true);
    expect(pool.find((r) => r.platform === 'tiktok')!.handle.defaultHandle).toBe(true);
  });

  it('merges re-exports of one page and deduplicates its comments', () => {
    const yt = pool.filter((r) => r.platform === 'youtube');
    const threads = new Set(yt.map((r) => r.threadId));
    expect(threads.size).toBe(6); // 7 files, 6 pages
    const thread0 = yt.filter((r) => r.text.includes('(#0)'));
    expect(new Set(thread0.map((r) => r.threadId)).size).toBe(1);
    expect(thread0).toHaveLength(HUMAN_LINES.length); // no duplicates from the re-export
    expect(yt.some((r) => r.text === 'Late to this but what a video' && r.threadId === thread0[0]!.threadId)).toBe(true);
    expect(new Set(pool.map((r) => r.id)).size).toBe(pool.length);
  });

  it('scores with the current engine and tags strata hints', () => {
    const scam = pool.find((r) => r.text === SCAM)!;
    expect(scam.level).not.toBe('low');
    expect(scam.flags.join(' ')).toMatch(/Contact handoff/);
    expect(scam.stratumHint).toEqual(expect.arrayContaining(['flagged', 'scam-magnet-thread']));
    expect(scam.isReply).toBe(true);
    expect(scam.parentText).toContain('Great breakdown');
    const human = pool.find((r) => r.text.startsWith('I tried this recipe'))!;
    expect(human.level).toBe('low');
  });

  it('hint helpers', () => {
    expect(looksNonEnglish('Мне очень понравилось видео')).toBe(true);
    expect(looksNonEnglish('Muito obrigado, você é muito bom')).toBe(true);
    expect(looksNonEnglish('Thanks, this was really helpful')).toBe(false);
    expect(looksCapsOrEmoji('THIS IS SO TRUE LMAOOOOO')).toBe(true);
    expect(looksCapsOrEmoji('nice 🔥🔥🔥')).toBe(true);
    expect(looksCapsOrEmoji('nice video')).toBe(false);
    expect(handleTraits('Flimsy_Cheetah_4821', 'reddit')).toMatchObject({ defaultHandle: true, trailingDigits: 4, script: 'latin' });
  });
});

describe('sample', () => {
  it('builds tagged random + active strata within quotas, capped per thread', () => {
    const { queue, plans } = buildQueue(paths, { random: 10, active: 5, seed: 1, maxPerThread: 3, activePerThread: 2 });
    for (const p of PLATFORMS) {
      const mine = queue.filter((q) => q.platform === p);
      expect(mine.filter((q) => q.stratum === 'random').length).toBeLessThanOrEqual(10);
      expect(mine.filter((q) => q.stratum === 'active').length).toBeLessThanOrEqual(5);
      expect(plans[p]!.added.random).toBeGreaterThan(0);
    }
    const randomPerThread = new Map<string, number>();
    for (const q of queue.filter((x) => x.stratum === 'random')) randomPerThread.set(q.threadId, (randomPerThread.get(q.threadId) ?? 0) + 1);
    expect(Math.max(...randomPerThread.values())).toBeLessThanOrEqual(3);
    expect(new Set(queue.map((q) => q.ckey)).size).toBe(queue.length);
    // Scam comments are the most valuable active picks.
    expect(queue.filter((q) => q.stratum === 'active').some((q) => q.text === SCAM)).toBe(true);
    writeFileSync(paths.queue, `${queue.map((q) => JSON.stringify(q)).join('\n')}\n`);
  });

  it('active priority favors borderline and flagged comments', () => {
    const base = { score: 100, stratumHint: [] } as unknown as PoolRecord;
    expect(activePriority(base)).toBe(0);
    expect(activePriority({ ...base, score: 70, stratumHint: ['borderline'] })).toBeGreaterThan(
      activePriority({ ...base, score: 55, stratumHint: ['borderline'] }),
    );
    expect(activePriority({ ...base, score: 30, stratumHint: ['flagged'] })).toBeGreaterThan(0);
  });
});

describe('label', () => {
  it('shows same-author replies as blind context, including in gold mode', () => {
    const contextDir = mkdtempSync(join(tmpdir(), 'sg-label-context-'));
    try {
      const contextPaths = privatePaths(contextDir);
      const base = readJsonl<PoolRecord>(paths.pool)[0]!;
      const top: QueueRecord = {
        ...base,
        id: 'context-top',
        ckey: 'context-top',
        threadId: 'context-thread',
        authorHash: 'same-author',
        text: 'A plausible top-level investment story',
        isReply: false,
        stratum: 'random',
      };
      const sameAuthorReplies: PoolRecord[] = [
        { ...top, id: 'context-reply-1', ckey: 'context-reply-1', text: 'The first self-reply supplies social proof', isReply: true },
        { ...top, id: 'context-reply-2', ckey: 'context-reply-2', text: 'The second self-reply supplies a contact handoff', isReply: true },
      ];
      const unrelated: PoolRecord = {
        ...top,
        id: 'context-other-author',
        ckey: 'context-other-author',
        authorHash: 'different-author',
        text: 'An unrelated person replies in the same thread',
        isReply: true,
      };
      writeFileSync(contextPaths.pool, `${[top, ...sameAuthorReplies, unrelated].map((r) => JSON.stringify(r)).join('\n')}\n`);
      writeFileSync(contextPaths.queue, `${JSON.stringify(top)}\n`);

      const s = loadSession(contextPaths, 'gold', 1);
      const screen = render(s, false);
      expect(screen).toContain('Other replies by this author in this thread:');
      expect(screen).toContain(sameAuthorReplies[0]!.text);
      expect(screen).toContain(sameAuthorReplies[1]!.text);
      expect(screen).not.toContain(unrelated.text);
      expect(screen).toContain('Engine & LLM: hidden (gold labels are blind)');
      expect(screen).not.toContain(`trust ${top.score}`);
      expect(applyKey(s, 'v')).toBe('ignored');
    } finally {
      rmSync(contextDir, { recursive: true, force: true });
    }
  });

  it('labels with single keys, hides the engine until peek, undoes, and resumes', () => {
    const s = loadSession(paths);
    const first = current(s)!;
    const screen = render(s, false);
    expect(screen).toContain('Engine: hidden');
    expect(screen).not.toContain(`trust ${first.score}`);
    expect(screen).toContain(first.text);
    expect(screen).toMatch(/YouTube: 0\/\d+/);

    expect(applyKey(s, 'v')).toBe('peek');
    expect(render(s, false)).toContain(`trust ${first.score}`);
    expect(applyKey(s, 'x')).toBe('ignored');

    expect(applyKey(s, 'h')).toBe('labeled');
    expect(render(s, false)).toContain('Engine: hidden'); // peek resets per comment
    const second = current(s)!;
    expect(applyKey(s, 's')).toBe('labeled');
    expect(applyKey(s, 'b')).toBe('undone');
    expect(current(s)!.ckey).toBe(second.ckey);
    expect(applyKey(s, 'u')).toBe('labeled');
    expect(applyKey(s, 'q')).toBe('quit');

    const resumed = loadSession(paths);
    const labels = [...resumed.labeled.values()];
    expect(labels.map((l) => l.label)).toEqual(['human', 'uncertain']);
    expect(current(resumed)!.ckey).not.toBe(first.ckey);
    expect(progress(resumed).reduce((n, p) => n + p.done, 0)).toBe(2);
  });

  it('--eligible-only uses the split holdout rules without changing queue records', () => {
    const queue = readJsonl<QueueRecord>(paths.queue);
    const eligible = queue.find((q) => q.platform !== 'steam')!;
    const offSurface = { ...eligible, id: 'off-surface', ckey: 'off-surface', surface: 'off-surface' as const };
    const early = {
      ...eligible,
      id: 'early',
      ckey: 'early',
      source: 'arctic-shift',
      captureLagSec: 3599,
    };
    writeFileSync(paths.queue, `${[offSurface, early, ...queue].map((q) => JSON.stringify(q)).join('\n')}\n`);

    const session = loadSession(paths, 'default', 0, { eligibleOnly: true });
    expect(session.queue.some((q) => q.ckey === offSurface.ckey || q.ckey === early.ckey)).toBe(false);
    expect(session.queue.some((q) => q.ckey === eligible.ckey)).toBe(true);
    expect(session.queue.every((q) => q.surface !== 'off-surface')).toBe(true);

    writeFileSync(paths.queue, `${queue.map((q) => JSON.stringify(q)).join('\n')}\n`);
  });

  it('--active-first prioritizes flagged and scam-heavy active rows, then random rows', () => {
    const base = readJsonl<QueueRecord>(paths.queue)[0]!;
    const rows: QueueRecord[] = [
      { ...base, ckey: 'random', stratum: 'random', stratumHint: [] },
      { ...base, ckey: 'active-plain', stratum: 'active', stratumHint: ['borderline'] },
      { ...base, ckey: 'active-scam-heavy', stratum: 'active', stratumHint: ['scam-magnet-thread'] },
      { ...base, ckey: 'active-flagged', stratum: 'active', stratumHint: ['flagged'] },
      { ...base, ckey: 'active-both', stratum: 'active', stratumHint: ['flagged', 'scam-magnet-thread'] },
    ];
    expect(fastTrackQueue(rows).map((q) => q.ckey)).toEqual([
      'active-both',
      'active-flagged',
      'active-scam-heavy',
      'active-plain',
      'random',
    ]);
  });

  it('labels the whole queue (by text: scam → bot)', () => {
    const s = loadSession(paths);
    for (let item = current(s); item; item = current(s)) applyKey(s, item.text === SCAM ? 's' : 'h');
    expect(render(s, false)).toContain('Queue finished');
  });

  it('parses blind batch controls and validates indexes', () => {
    expect(parseBatchCommand('', 10)).toEqual({ kind: 'all-human' });
    expect(parseBatchCommand('2 7', 10)).toEqual({ kind: 'review', indexes: [2, 7] });
    expect(parseBatchCommand('7 2 7', 10)).toEqual({ kind: 'review', indexes: [2, 7] });
    expect(parseBatchCommand('s 2 7', 10)).toEqual({ kind: 'mark-scam', indexes: [2, 7] });
    expect(parseBatchCommand('b', 10)).toEqual({ kind: 'undo' });
    expect(parseBatchCommand('q', 10)).toEqual({ kind: 'quit' });
    expect(parseBatchCommand('0 11', 10).kind).toBe('invalid');
    expect(parseBatchCommand('s', 10).kind).toBe('invalid');
  });

  it('renders only blind compact batch context and marks authors with multiple replies', () => {
    const batchDir = mkdtempSync(join(tmpdir(), 'sg-label-batch-render-'));
    try {
      const batchPaths = privatePaths(batchDir);
      const base = readJsonl<PoolRecord>(paths.pool)[0]!;
      const top: QueueRecord = {
        ...base,
        id: 'batch-top',
        ckey: 'batch-top',
        threadId: 'batch-thread',
        authorHash: 'batch-author',
        text: 'A long ordinary comment '.repeat(12),
        isReply: false,
        stratum: 'active',
        score: 17,
        level: 'high',
        flags: ['SECRET ENGINE FLAG'],
        stratumHint: ['flagged', 'scam-magnet-thread'],
      };
      const random: QueueRecord = { ...top, id: 'batch-random', ckey: 'batch-random', authorHash: 'other', text: 'Short human reply', stratum: 'random' };
      const replies: PoolRecord[] = [
        { ...top, id: 'batch-reply-1', ckey: 'batch-reply-1', text: 'First reply', isReply: true },
        { ...top, id: 'batch-reply-2', ckey: 'batch-reply-2', text: 'Second reply', isReply: true },
      ];
      writeFileSync(batchPaths.pool, `${[top, random, ...replies].map((record) => JSON.stringify(record)).join('\n')}\n`);
      writeFileSync(batchPaths.queue, `${[random, top].map((record) => JSON.stringify(record)).join('\n')}\n`);

      const s = loadSession(batchPaths, 'default', 0, { activeFirst: true });
      expect(upcoming(s, 1).map((item) => item.ckey)).toEqual([top.ckey]);
      const screen = renderBatch(s, 2, false);
      expect(screen).toMatch(/1\. [A-Za-z]+ · active · author has 2 replies/);
      expect(screen).toMatch(/2\. [A-Za-z]+ · random/);
      expect(screen).not.toContain('SECRET ENGINE FLAG');
      expect(screen).not.toMatch(/trust 17|scam-magnet-thread|flagged/);
      expect(compactSnippet(top.text)).toHaveLength(2);
      expect(compactSnippet(top.text).every((line) => line.length <= 64)).toBe(true);
    } finally {
      rmSync(batchDir, { recursive: true, force: true });
    }
  });

  it('saves bulk humans and reviewed items in the existing JSONL shape, then undoes each transaction', () => {
    const batchDir = mkdtempSync(join(tmpdir(), 'sg-label-batch-save-'));
    try {
      const batchPaths = privatePaths(batchDir);
      const base = readJsonl<PoolRecord>(paths.pool)[0]!;
      const queue = Array.from({ length: 4 }, (_, index): QueueRecord => ({
        ...base,
        id: `batch-${index + 1}`,
        ckey: `batch-${index + 1}`,
        text: `Batch comment ${index + 1}`,
        stratum: index < 2 ? 'active' : 'random',
      }));
      writeFileSync(batchPaths.pool, '');
      writeFileSync(batchPaths.queue, `${queue.map((record) => JSON.stringify(record)).join('\n')}\n`);
      const s = loadSession(batchPaths, 'default', 0, { eligibleOnly: true, activeFirst: true });
      const shown = upcoming(s, 3);
      const bulk = saveLabels(
        s,
        [shown[0]!, shown[2]!].map((item) => ({ item, label: 'human' as const })),
        new Date('2026-12-11T12:00:00Z'),
      );
      expect(current(s)!.ckey).toBe(shown[1]!.ckey);
      expect(applyKey(s, 's', new Date('2026-12-11T12:01:00Z'))).toBe('labeled');

      const records = readJsonl<LabeledRecord>(batchPaths.labeled);
      expect(records.map((record) => record.ckey)).toEqual([shown[0]!.ckey, shown[2]!.ckey, shown[1]!.ckey]);
      expect(records.map((record) => record.label)).toEqual(['human', 'human', 'bot']);
      expect(records.every((record) => record.labelSource === 'human')).toBe(true);
      expect(records.every((record) => !('batch' in record))).toBe(true);
      expect(current(loadSession(batchPaths, 'default', 0, { eligibleOnly: true, activeFirst: true }))!.ckey).toBe(queue[3]!.ckey);

      expect(undoSaved(s)).toBe(true);
      expect(current(s)!.ckey).toBe(shown[1]!.ckey);
      expect(undoSaved(s, bulk.length)).toBe(true);
      expect(current(s)!.ckey).toBe(shown[0]!.ckey);
      expect(readJsonl<LabeledRecord>(batchPaths.labeled)).toEqual([]);
    } finally {
      rmSync(batchDir, { recursive: true, force: true });
    }
  });

  it('never re-queues a labeled comment', () => {
    const labeled = new Set([...latestLabels(paths.labeled).values()].map((l) => l.ckey));
    const { queue } = buildQueue(paths, { random: 50, active: 50, seed: 2, maxPerThread: 50, activePerThread: 50 });
    expect(queue.some((q) => labeled.has(q.ckey))).toBe(false);
  });
});

describe('split', () => {
  const read = (name: string) => readJsonl<SplitRecord>(join(paths.splits, name));
  let pinnedTrainThreads: string[] = [];

  it('refuses to freeze a holdout from too few labels', () => {
    expect(() => buildSplits(paths, { seed: 3, force: false, minLabels: 1000, allowSmall: false })).toThrow(/frozen once written/);
  });

  it('60/20/20 by thread: no thread crosses splits, uncertain left out', () => {
    pinnedTrainThreads = resolveTrainThreadSelectors(paths, ['youtube-0']);
    const { manifest } = buildSplits(paths, {
      seed: 3,
      force: false,
      minLabels: 1000,
      allowSmall: true,
      trainThreads: pinnedTrainThreads,
    });
    const train = read('train.jsonl');
    const val = read('val.jsonl');
    const holdout = read('holdout.jsonl');
    const threadsOf = (rs: SplitRecord[]) => new Set(rs.map((r) => r.threadId));
    for (const [a, b] of [[train, val], [train, holdout], [val, holdout]] as const) {
      for (const t of threadsOf(a)) expect(threadsOf(b).has(t)).toBe(false);
    }
    const all = [...train, ...val, ...holdout];
    expect(all.every((r) => r.label === 'human' || r.label === 'bot')).toBe(true);
    expect(all.length).toBe([...latestLabels(paths.labeled).values()].filter((l) => l.label !== 'uncertain').length);
    expect(holdout.length / all.length).toBeGreaterThan(0.1);
    expect(holdout.length / all.length).toBeLessThan(0.3);
    expect(train.length).toBeGreaterThan(holdout.length);
    expect(manifest.holdoutSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(manifest.trainThreads).toEqual(pinnedTrainThreads);
    expect(pinnedTrainThreads.every((threadId) => train.some((r) => r.threadId === threadId))).toBe(true);
  });

  it('keeps the holdout frozen: later runs re-split train/val only, --force rebuilds', () => {
    const before = readFileSync(join(paths.splits, 'holdout.jsonl'), 'utf8');
    // New labels arrive (a new thread) after the freeze.
    const extra = page('reddit', 9);
    writeSnapshot(paths, 'reddit-9.json', 'reddit', extra, 'Thread 9 on reddit', '2026-12-06T09:00:00Z');
    ingest(paths);
    const { queue } = buildQueue(paths, { random: 100, active: 0, seed: 4, maxPerThread: 100, activePerThread: 1 });
    writeFileSync(paths.queue, `${queue.map((q) => JSON.stringify(q)).join('\n')}\n`);
    const s = loadSession(paths);
    for (let item = current(s); item; item = current(s)) applyKey(s, 'h');

    const result = buildSplits(paths, {
      seed: 5,
      force: false,
      minLabels: 1000,
      allowSmall: false,
      trainThreads: pinnedTrainThreads,
    });
    expect(result.holdoutWritten).toBe(false);
    expect(readFileSync(join(paths.splits, 'holdout.jsonl'), 'utf8')).toBe(before);
    const trainVal = [...read('train.jsonl'), ...read('val.jsonl')];
    expect(trainVal.some((r) => r.text.includes('(#9)'))).toBe(true);
    const holdoutThreads = new Set(read('holdout.jsonl').map((r) => r.threadId));
    expect(trainVal.some((r) => holdoutThreads.has(r.threadId))).toBe(false);

    const forced = buildSplits(paths, {
      seed: 6,
      force: true,
      minLabels: 1,
      allowSmall: false,
      trainThreads: pinnedTrainThreads,
    });
    expect(forced.holdoutWritten).toBe(true);
  });
});

describe('npm run eval -- --dataset', () => {
  it('rescores a private split from raw/ with Wilson intervals per platform and stratum', () => {
    const file = join(paths.splits, 'holdout.jsonl');
    const { report, fromStoredScore } = evaluatePrivateDataset(file, paths);
    expect(fromStoredScore).toBe(0);
    const t = report.metrics.thresholds.find((x) => x.threshold === 'caution-or-worse')!;
    expect(t.overall.humanFprCi).not.toBeNull();
    expect(Object.keys(t.byPlatform).length).toBeGreaterThan(1);
    expect(Object.keys(report.dataset.bySource).every((k) => k.startsWith('real-'))).toBe(true);
    // Every scam comment in the holdout is caught; no human flagged.
    expect(t.overall.fp).toBe(0);
  });

  it('gates missing live scores unless exploratory fallback is explicit', () => {
    const labeled = readJsonl<LabeledRecord>(paths.labeled);
    const gone = labeled.find((r) => r.label === 'human')!;
    const file = join(dir, 'orphan.jsonl');
    writeFileSync(file, `${JSON.stringify({ ...gone, ckey: 'missing-comment-key' })}\n`);
    expect(() => evaluatePrivateDataset(file, paths)).toThrow(/Zero-fallback gate failed/);
    const { fromStoredScore, report } = evaluatePrivateDataset(file, paths, { exploratoryFallback: true });
    expect(fromStoredScore).toBe(1);
    expect(report.predictions[0]!.trustScore).toBe(gone.score);
  });

  it('resolves dataset paths relative to eval/datasets', () => {
    expect(resolveDataset('private/splits/holdout.jsonl').replace(/\\/g, '/')).toMatch(/eval\/datasets\/private\/splits\/holdout\.jsonl$/);
  });
});

describe('default `npm run eval` is unchanged', () => {
  it('skips the toolkit files under eval/datasets/private', () => {
    const files = listJsonl('eval/datasets').map((f) => f.replace(/\\/g, '/'));
    expect(files.some((f) => /private\/(raw|splits|results)\/|pool\.jsonl|queue\.jsonl|labeled-2026\.jsonl/.test(f))).toBe(false);
    expect(files.some((f) => f.endsWith('adversarial-probe.jsonl'))).toBe(true);
  });

  it('queue / pool records stay out of the CI datasets', () => {
    expect(existsSync(paths.queue)).toBe(true);
    expect(readJsonl<QueueRecord>(paths.queue).every((q) => q.stratum === 'random' || q.stratum === 'active')).toBe(true);
  });
});
