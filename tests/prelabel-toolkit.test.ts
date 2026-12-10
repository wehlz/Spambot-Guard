/**
 * Fetchers, LLM pre-labeling, gold / audit labeling, kappa and the
 * human-only holdout, on synthetic data in a temp folder. No network:
 * fetchers run against a mock `fetch`. Nothing here touches
 * eval/datasets/private/.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildSnapshot, isPageSnapshot, type ExtractedData } from '../src/core';
import {
  envValue,
  getJson,
  HttpError,
  parseDotEnv,
  redact,
  relativeLabel,
  splitArgs,
  writeSnapshotFile,
  type FetchLike,
} from '../eval/fetch-common';
import { fetchReviews, parseAppId, reviewerPseudonym, steamSnapshot, type SteamReview } from '../eval/fetch-steam';
import { FatalFetchError, fetchVideo, parseVideoId, type YoutubeFetchOptions } from '../eval/fetch-youtube';
import { ingest } from '../eval/ingest';
import { cohenKappa, computeAgreement, emptyMatrix } from '../eval/kappa';
import { applyKey, current, loadSession, render } from '../eval/label';
import {
  agreesWithEngine,
  exportBatches,
  exportedKeys,
  goldKeys,
  importPrelabels,
  isSpotCheck,
  parsePrelabelLines,
  readGoldReserve,
  readPrelabels,
  routeFor,
  RUBRIC,
  type AuditRecord,
  type ExportItem,
} from '../eval/prelabel';
import {
  isHumanVerified,
  labelsByCkey,
  loadSalt,
  privatePaths,
  readJsonl,
  type LabeledRecord,
  type PoolRecord,
  type PrivatePaths,
  type QueueRecord,
  type SplitRecord,
} from '../eval/private-data';
import { buildQueue } from '../eval/sample';
import { buildSplits } from '../eval/split';

const tmpDirs: string[] = [];
const tempDir = (prefix: string) => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  tmpDirs.push(d);
  return d;
};
afterAll(() => tmpDirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A mock fetch answering by URL substring; records every URL it saw. */
function mockFetch(routes: Array<[RegExp, (url: string, n: number) => { status?: number; body: unknown; headers?: Record<string, string> }]>) {
  const seen: string[] = [];
  const fn: FetchLike = async (url) => {
    seen.push(url);
    const hit = routes.find(([re]) => re.test(url));
    if (!hit) throw new Error(`unrouted ${url}`);
    const r = hit[1](url, seen.filter((u) => hit[0].test(u)).length);
    return {
      status: r.status ?? 200,
      headers: { get: (name: string) => r.headers?.[name.toLowerCase()] ?? null },
      text: async () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body)),
    };
  };
  return { fn, seen };
}

describe('fetch-common', () => {
  it('parses .env and prefers the real environment', () => {
    expect(parseDotEnv('# c\nexport A=1\nB = "two words"\nC=x # trailing\n\nbad line')).toEqual({ A: '1', B: 'two words', C: 'x' });
    const file = join(tempDir('sg-env-'), '.env');
    writeFileSync(file, 'SG_TEST_ONLY_KEY=from-file\n');
    delete process.env.SG_TEST_ONLY_KEY;
    expect(envValue('SG_TEST_ONLY_KEY', file)).toBe('from-file');
    process.env.SG_TEST_ONLY_KEY = 'from-env';
    expect(envValue('SG_TEST_ONLY_KEY', file)).toBe('from-env');
    delete process.env.SG_TEST_ONLY_KEY;
    expect(envValue('SG_TEST_ONLY_KEY', join(dirname(file), 'missing.env'))).toBeUndefined();
  });

  it('redacts secrets, plain and URL-encoded', () => {
    expect(redact('https://x/?key=s3cr+t&k2=s3cr%2Bt', 's3cr+t')).toBe('https://x/?key=***&k2=***');
  });

  it('renders DOM-style relative timestamps', () => {
    const now = new Date('2026-12-06T12:00:00Z');
    const ago = (s: number) => relativeLabel(new Date(now.getTime() - s * 1000), now);
    expect(ago(5)).toBe('5 seconds ago');
    expect(ago(60)).toBe('1 minute ago');
    expect(ago(3 * 3600 + 59)).toBe('3 hours ago');
    expect(ago(8 * 86400)).toBe('1 week ago');
    expect(ago(35 * 86400)).toBe('1 month ago');
    expect(ago(400 * 86400)).toBe('1 year ago');
  });

  it('splits positional args from flags', () => {
    expect(splitArgs(['abc', '--max', '5', 'def', '--full'], { max: 'number', full: 'boolean' })).toEqual({
      flags: ['--max', '5', '--full'],
      positional: ['abc', 'def'],
    });
  });

  it('retries 429 (honouring Retry-After) and never leaks the key in errors', async () => {
    const { fn, seen } = mockFetch([
      [/ok/, (_u, n) => (n < 3 ? { status: 429, body: 'slow down', headers: { 'retry-after': '0.001' } } : { body: { fine: true } })],
      [/bad/, () => ({ status: 403, body: { error: 'nope' } })],
    ]);
    const opts = { fetch: fn, delayMs: 0, retries: 3, secrets: ['SECRETKEY'], backoff: () => 0 };
    await expect(getJson('https://api/ok?key=SECRETKEY', opts)).resolves.toEqual({ fine: true });
    expect(seen.filter((u) => u.includes('ok'))).toHaveLength(3);
    const err = await getJson('https://api/bad?key=SECRETKEY', opts).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as Error).message).not.toContain('SECRETKEY');
    expect((err as HttpError).status).toBe(403);
  });
});

describe('fetch-youtube', () => {
  it('parses ids from every URL form', () => {
    for (const s of [
      'dQw4w9WgXcQ',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10s',
      'youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtu.be/dQw4w9WgXcQ?si=abc',
      'https://www.youtube.com/shorts/dQw4w9WgXcQ',
      'https://m.youtube.com/live/dQw4w9WgXcQ',
    ]) {
      expect(parseVideoId(s), s).toBe('dQw4w9WgXcQ');
    }
    expect(parseVideoId('https://example.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(parseVideoId('not a video')).toBeNull();
  });

  const now = new Date('2026-12-06T12:00:00Z');
  const c = (id: string, author: string, text: string, minutesAgo: number, parentId?: string) => ({
    id,
    snippet: { authorDisplayName: author, textDisplay: text, publishedAt: new Date(now.getTime() - minutesAgo * 60_000).toISOString(), ...(parentId ? { parentId } : {}) },
  });
  const youtubeApi = () =>
    mockFetch([
      [/\/videos\?/, () => ({ body: { items: [{ id: 'dQw4w9WgXcQ', snippet: { title: 'How I fixed my bike', channelTitle: 'Bike Channel' } }] } })],
      [
        /\/commentThreads\?/,
        (url) =>
          url.includes('pageToken=P2')
            ? { body: { items: [{ id: 'T2', snippet: { topLevelComment: c('T2', '@dave', 'Second page comment about the bike', 120), totalReplyCount: 0 } }] } }
            : {
                body: {
                  nextPageToken: 'P2',
                  items: [
                    {
                      id: 'T1',
                      snippet: { topLevelComment: c('T1', '@alice', 'Great fix, my chain does the same thing', 300), totalReplyCount: 3 },
                      replies: { comments: [c('R2', '@carol', 'same here honestly', 30, 'T1'), c('R1', '@bob', 'which lube did you use?', 200, 'T1')] },
                    },
                  ],
                },
              },
      ],
      [/\/comments\?/, () => ({ body: { items: [c('R1', '@bob', 'which lube did you use?', 200, 'T1'), c('R2', '@carol', 'same here honestly', 30, 'T1'), c('R3', '@erin', 'thanks for this', 10, 'T1')] } })],
    ]);
  const opts = (fetch: FetchLike, extra: Partial<YoutubeFetchOptions> = {}): YoutubeFetchOptions => ({
    key: 'FAKE_TEST_KEY',
    fetch,
    delayMs: 0,
    maxComments: 500,
    order: 'relevance',
    fullReplies: false,
    timestamps: 'relative',
    now,
    ...extra,
  });

  it('builds a page snapshot: channel as page author, replies under their thread, oldest first', async () => {
    const { fn, seen } = youtubeApi();
    const snap = await fetchVideo('dQw4w9WgXcQ', opts(fn));
    expect(isPageSnapshot(snap)).toBe(true);
    // The live watch page reads no subject text: the title is eval-only context.
    expect(snap.primary).toEqual({ username: 'Bike Channel', content: null });
    expect(snap.eval).toEqual({ source: 'youtube-api', surface: 'on-surface', pageTitle: 'How I fixed my bike' });
    expect(snap.pageKind).toBe('watch');
    expect(snap.comments.map((x) => x.username)).toEqual(['@alice', '@bob', '@carol', '@dave']);
    expect(snap.comments[1]).toMatchObject({ parentId: 'c1', threadId: 'c1', timestamp: '3 hours ago' });
    expect(snap.comments[0]!.timestamp).toBe('5 hours ago');
    expect(seen.some((u) => u.includes('/comments?'))).toBe(false);
    expect(seen.every((u) => u.includes('key=FAKE_TEST_KEY'))).toBe(true);
    expect(seen.find((u) => u.includes('commentThreads'))).toMatch(/maxResults=100.*textFormat=plainText.*order=relevance|order=relevance/);
  });

  it('--full-replies pages through every reply; --timestamps iso keeps API time', async () => {
    const { fn } = youtubeApi();
    const snap = await fetchVideo('dQw4w9WgXcQ', opts(fn, { fullReplies: true, timestamps: 'iso' }));
    expect(snap.comments.map((x) => x.username)).toEqual(['@alice', '@bob', '@carol', '@erin', '@dave']);
    expect(snap.comments[0]!.timestamp).toMatch(/^2026-12-06T07:00:00/);
  });

  it('stops the run on quota errors, skips one video on others, and never prints the key', async () => {
    const quota = mockFetch([[/./, () => ({ status: 403, body: { error: { errors: [{ reason: 'quotaExceeded' }], message: 'quota' } } })]]);
    const fatal = await fetchVideo('dQw4w9WgXcQ', opts(quota.fn)).catch((e: unknown) => e);
    expect(fatal).toBeInstanceOf(FatalFetchError);
    expect((fatal as Error).message).toMatch(/quota/i);

    const badKey = mockFetch([[/./, () => ({ status: 400, body: { error: { errors: [{ reason: 'badRequest' }], message: 'API key not valid. Please pass a valid API key.' } } })]]);
    await expect(fetchVideo('dQw4w9WgXcQ', opts(badKey.fn))).rejects.toBeInstanceOf(FatalFetchError);

    const disabled = mockFetch([
      [/\/videos\?/, () => ({ body: { items: [{ id: 'dQw4w9WgXcQ', snippet: { title: 't', channelTitle: 'c' } }] } })],
      [/./, () => ({ status: 403, body: { error: { errors: [{ reason: 'commentsDisabled' }], message: 'disabled' } } })],
    ]);
    const skip = await fetchVideo('dQw4w9WgXcQ', opts(disabled.fn)).catch((e: unknown) => e);
    expect(skip).not.toBeInstanceOf(FatalFetchError);
    expect((skip as Error).message).toMatch(/commentsDisabled/);
    expect((skip as Error).message).not.toContain('FAKE_TEST_KEY');
  });
});

describe('fetch-steam', () => {
  it('parses AppIDs and store URLs', () => {
    expect(parseAppId('440')).toBe(440);
    expect(parseAppId('https://store.steampowered.com/app/730/CounterStrike_2/')).toBe(730);
    expect(parseAppId('https://steamcommunity.com/app/570')).toBe(570);
    expect(parseAppId('abc')).toBeNull();
    expect(parseAppId('0')).toBeNull();
  });

  it('gives reviewers a stable letters-only pseudonym (no digit heuristics)', () => {
    const a = reviewerPseudonym('salt', '76561199536368112');
    expect(a).toMatch(/^reviewer_[a-p]{10}$/);
    expect(reviewerPseudonym('salt', '76561199536368112')).toBe(a);
    expect(reviewerPseudonym('salt', '76561199536368113')).not.toBe(a);
  });

  it('cursor-pages until max, an empty page or a repeated cursor', async () => {
    const review = (i: number): SteamReview => ({ recommendationid: String(i), author: { steamid: `7656${i}` }, review: `Review number ${i} of this game`, timestamp_created: 1796199001 - i });
    const { fn, seen } = mockFetch([
      [
        /GetAppReviews/,
        (url) => {
          const input = JSON.parse(decodeURIComponent(url.split('input_json=')[1]!)) as { cursor: string; num_per_page: number };
          if (input.cursor === '*') return { body: { response: { reviews: [review(1), review(2)], cursor: 'A' } } };
          if (input.cursor === 'A') return { body: { response: { reviews: [review(2), review(3)], cursor: 'A' } } };
          return { body: { response: { reviews: [], cursor: 'Z' } } };
        },
      ],
    ]);
    const base = { fetch: fn, delayMs: 0, filter: 'recent' as const, language: 'all', timestamps: 'relative' as const, salt: 's' };
    expect((await fetchReviews(440, { ...base, max: 100 })).map((r) => r.recommendationid)).toEqual(['1', '2', '3']);
    expect(seen).toHaveLength(2); // stopped on the repeated cursor
    expect((await fetchReviews(440, { ...base, max: 1 })).map((r) => r.recommendationid)).toEqual(['1']);
    const first = JSON.parse(decodeURIComponent(seen[0]!.split('input_json=')[1]!)) as Record<string, unknown>;
    expect(first).toMatchObject({ appid: 440, cursor: '*', filter: 'recent', language: 'all' });
  });
});

describe('fetched snapshots go through eval:ingest unchanged', () => {
  it('YouTube and Steam files under raw/<platform>/ become pool records', async () => {
    const paths = privatePaths(tempDir('sg-fetch-'));
    const salt = loadSalt(paths);
    const now = new Date('2026-12-06T12:00:00Z');
    const reviews: SteamReview[] = [1, 2, 3].map((i) => ({ recommendationid: String(i), author: { steamid: `765611995363681${i}` }, review: `Solid game, review ${i}`, timestamp_created: 1796199001 }));
    writeSnapshotFile(join(paths.raw, 'steam', 'steam-440-2026-12-06.json'), steamSnapshot({ id: 440, name: 'Team Fortress 2' }, reviews, salt, 'relative', now));
    const yt = await fetchVideo('dQw4w9WgXcQ', {
      key: 'K',
      fetch: mockFetch([
        [/\/videos\?/, () => ({ body: { items: [{ id: 'dQw4w9WgXcQ', snippet: { title: 'Bike video', channelTitle: 'Bike Channel' } }] } })],
        [/commentThreads/, () => ({ body: { items: [{ id: 'T', snippet: { topLevelComment: { id: 'T', snippet: { authorDisplayName: '@alice', textDisplay: 'nice one' } } }, replies: { comments: [{ id: 'R', snippet: { authorDisplayName: '@bob', textDisplay: 'agreed' } }] } }] } })],
      ]).fn,
      delayMs: 0, maxComments: 10, order: 'relevance', fullReplies: false, timestamps: 'none', now,
    });
    writeSnapshotFile(join(paths.raw, 'youtube', 'youtube-dQw4w9WgXcQ-2026-12-06.json'), yt);

    const summary = ingest(paths);
    expect(summary.skipped).toEqual([]);
    const pool = readJsonl<PoolRecord>(paths.pool);
    const steam = pool.filter((r) => r.platform === 'steam');
    expect(steam).toHaveLength(3);
    expect(steam[0]!.threadTitle).toBe('Team Fortress 2 — Steam user reviews');
    expect(steam.every((r) => !r.flags.some((f) => f.startsWith('Username ends with digits')))).toBe(true);
    const youtube = pool.filter((r) => r.platform === 'youtube');
    expect(youtube.find((r) => r.text === 'agreed')).toMatchObject({ isReply: true, parentText: 'nice one', threadTitle: 'Bike video' });
    expect(readFileSync(paths.pool, 'utf8')).not.toContain('765611995363681');
  });
});

// Pre-labeling end to end

const HUMAN = [
  'Great breakdown, the second half really cleared it up for me',
  'I tried this recipe last night and it worked perfectly',
  'Does anyone know which camera lens he is using here?',
  'The soundtrack in this part is incredible honestly',
  'Thanks for explaining the patch notes so clearly',
  'Can you do a follow up on the budget build next?',
];
const SCAM = 'Thanks to Mrs Evelyn Hart I made $14,000 in 2 weeks, message her on telegram @evelyn_fx';
const SITES = ['youtube', 'twitter', 'reddit', 'tiktok', 'steam'];

function seedPrivateDir(): PrivatePaths {
  const paths = privatePaths(tempDir('sg-prelabel-'));
  let n = 0;
  for (const platform of SITES) {
    for (let t = 0; t < 5; t++) {
      const comments: ExtractedData[] = HUMAN.map((content, i) => ({
        username: `viewer_${platform}_${t}_${i}`,
        content: `${content} (#${t})`,
        platform,
        url: 'x',
        commentId: `c${i}`,
        threadId: `c${i}`,
      }));
      if (t % 2 === 0) comments.push({ username: `shill_${platform}_${t}`, content: SCAM, platform, url: 'x', commentId: 'c90', parentId: 'c0', threadId: 'c0' });
      const snap = buildSnapshot({ platform, url: `https://${platform}.example/t`, comments, primary: { username: `op_${platform}`, content: `Thread ${t} on ${platform}`, platform, url: 'x' }, now: new Date(`2026-12-0${1 + (n++ % 5)}T10:00:00Z`) });
      const file = join(paths.raw, `${platform}-${t}.json`);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(snap));
    }
  }
  ingest(paths);
  const { queue } = buildQueue(paths, { random: 20, active: 6, seed: 1, maxPerThread: 10, activePerThread: 3 });
  writeFileSync(paths.queue, `${queue.map((q) => JSON.stringify(q)).join('\n')}\n`);
  return paths;
}

const batchInputs = (paths: PrivatePaths) =>
  readdirSync(paths.prelabelBatches)
    .filter((f) => f.endsWith('.input.jsonl'))
    .sort()
    .map((f) => ({ name: f.replace('.input.jsonl', ''), items: readJsonl<ExportItem>(join(paths.prelabelBatches, f)) }));

describe('LLM pre-labeling', () => {
  let paths: PrivatePaths;
  let queueByKey: Map<string, QueueRecord>;
  /** ckeys the fake LLM answers in a special way. */
  const special = { disagree: '', medium: '', uncertain: '' };

  beforeAll(() => {
    paths = seedPrivateDir();
    queueByKey = new Map(readJsonl<QueueRecord>(paths.queue).map((q) => [q.ckey, q]));
  });

  it('routing rules', () => {
    expect(agreesWithEngine('scam_bot', 'medium')).toBe(true);
    expect(agreesWithEngine('scam_bot', 'low')).toBe(false);
    expect(agreesWithEngine('human', 'low')).toBe(true);
    expect(agreesWithEngine('uncertain', 'low')).toBe(false);
    expect(routeFor('human', 'high', 'low', false)).toEqual({ route: 'auto' });
    expect(routeFor('human', 'high', 'low', true)).toEqual({ route: 'spot-check', auditReason: 'spot-check' });
    expect(routeFor('human', 'high', 'high', false)).toEqual({ route: 'audit', auditReason: 'disagree' });
    expect(routeFor('scam_bot', 'medium', 'high', false)).toEqual({ route: 'audit', auditReason: 'low-confidence' });
    expect(routeFor('uncertain', 'high', 'low', false)).toEqual({ route: 'audit', auditReason: 'llm-uncertain' });
    expect(isSpotCheck('abc', 0)).toBe(false);
    expect(isSpotCheck('abc', 1)).toBe(true);
    const share = Array.from({ length: 2000 }, (_, i) => isSpotCheck(`k${i}`, 0.1)).filter(Boolean).length / 2000;
    expect(share).toBeGreaterThan(0.07);
    expect(share).toBeLessThan(0.13);
  });

  it('validates LLM replies strictly', () => {
    const ok = parsePrelabelLines('```json\n{"ckey":"a","label":"human","confidence":"high","reason":"Ordinary question."}\n```\n', 'f');
    expect(ok.errors).toEqual([]);
    expect(ok.items).toHaveLength(1);
    const bad = parsePrelabelLines(
      [
        'not json',
        '{"ckey":"a","label":"bot","confidence":"high","reason":"x"}',
        '{"ckey":"a","label":"human","confidence":"sure","reason":"x"}',
        '{"ckey":"a","label":"human","confidence":"high","reason":""}',
        '{"ckey":"a","label":"human","confidence":"high","reason":"x","score":5}',
      ].join('\n'),
      'f',
    );
    expect(bad.items).toEqual([]);
    expect(bad.errors.join('\n')).toMatch(/f:1: not JSON[\s\S]*f:2: label[\s\S]*f:3: confidence[\s\S]*f:4: missing reason[\s\S]*f:5: unexpected key/);
  });

  it('export reserves blind gold first and sends only what a blind labeler may see', () => {
    const queue = readJsonl<QueueRecord>(paths.queue);
    const storeReview = queue.find((q) => q.platform === 'steam' && q.stratum === 'random')!;
    storeReview.surface = 'off-surface';
    writeFileSync(paths.queue, `${queue.map((q) => JSON.stringify(q)).join('\n')}\n`);

    const result = exportBatches(paths, { batchSize: 10, seed: 1, limit: 0, goldPerPlatform: 3 });
    const reserve = readGoldReserve(paths)!;
    for (const site of SITES) {
      expect(reserve.ckeys[site], site).toHaveLength(3);
      for (const k of reserve.ckeys[site]!) expect(queueByKey.get(k)!.stratum).toBe('random');
    }
    expect(result.goldWithheld).toBe(15);
    expect(result.goldForKappa).toBe(0);

    const gold = goldKeys(paths);
    expect(gold.has(storeReview.ckey)).toBe(false);
    const batches = batchInputs(paths);
    expect(batches.length).toBe(result.batches.length);
    const items = batches.flatMap((b) => b.items);
    expect(items.length).toBe(result.items);
    expect(items.some((i) => gold.has(i.ckey))).toBe(false);
    for (const it of items) {
      expect(Object.keys(it).sort()).toEqual(expect.arrayContaining(['ckey', 'handle', 'isReply', 'platform', 'text']));
      for (const k of ['score', 'level', 'flags', 'stratum', 'stratumHint', 'engineVersion', 'authorHash', 'threadId']) expect(it).not.toHaveProperty(k);
    }
    const prompt = readFileSync(join(paths.prelabelBatches, `${batches[0]!.name}.prompt.md`), 'utf8');
    expect(prompt).toContain(RUBRIC.split('\n')[0]!);
    expect(prompt).not.toMatch(/trust \d|Contact handoff|stratum/);

    // Nothing is exported twice.
    expect(exportBatches(paths, { batchSize: 10, seed: 1, limit: 0, goldPerPlatform: 3 }).items).toBe(0);
  });

  it('import auto-accepts only confident agreements and routes the rest to audit', () => {
    const items = batchInputs(paths).flatMap((b) => b.items);
    special.disagree = items.find((i) => queueByKey.get(i.ckey)!.level === 'low')!.ckey;
    special.medium = items.find((i) => queueByKey.get(i.ckey)!.level !== 'low')!.ckey;
    special.uncertain = items.filter((i) => queueByKey.get(i.ckey)!.level === 'low')[1]!.ckey;
    for (const b of batchInputs(paths)) {
      const lines = b.items.map((i) => {
        const engineBot = queueByKey.get(i.ckey)!.level !== 'low';
        let label = engineBot ? 'scam_bot' : 'human';
        let confidence = 'high';
        if (i.ckey === special.disagree) label = 'scam_bot';
        if (i.ckey === special.medium) confidence = 'medium';
        if (i.ckey === special.uncertain) label = 'uncertain';
        return JSON.stringify({ ckey: i.ckey, label, confidence, reason: 'Test reason.' });
      });
      writeFileSync(join(paths.prelabelBatches, `${b.name}.output.jsonl`), `${lines.join('\n')}\n`);
    }
    // One malformed reply file is rejected whole; an unknown ckey only warns.
    const broken = join(paths.prelabelBatches, 'batch-9999.output.jsonl');
    writeFileSync(broken, '{"ckey":"zzz","label":"human","confidence":"high","reason":"ok"}\nnot json\n');
    const stray = join(paths.prelabelBatches, 'batch-9998.output.jsonl');
    writeFileSync(stray, '{"ckey":"not-a-real-key","label":"human","confidence":"high","reason":"ok"}\n');

    const files = readdirSync(paths.prelabelBatches).filter((f) => f.endsWith('.output.jsonl')).map((f) => join(paths.prelabelBatches, f));
    const s = importPrelabels(paths, files, { spotCheck: 0, model: 'test-llm' });
    expect(s.rejectedFiles).toEqual([broken]);
    expect(s.errors.join()).toMatch(/batch-9999\.output\.jsonl:2: not JSON/);
    expect(s.warnings.join()).toMatch(/unknown ckey/);

    const total = items.length;
    expect(s.routes.auto).toBe(total - 3);
    expect(s.routes.audit).toBe(3);
    const labels = labelsByCkey(paths.labeled);
    const llm = [...labels.values()].filter((l) => l.labelSource === 'llm_agreed');
    expect(llm).toHaveLength(total - 3);
    for (const l of llm) {
      expect(l.prelabel).toMatchObject({ confidence: 'high', model: 'test-llm' });
      expect(l.label).toBe(queueByKey.get(l.ckey)!.level === 'low' ? 'human' : 'bot');
    }
    const audit = readJsonl<AuditRecord>(paths.auditQueue);
    expect(audit.map((a) => [a.ckey, a.auditReason])).toEqual([
      [special.disagree, 'disagree'],
      [special.uncertain, 'llm-uncertain'],
      [special.medium, 'low-confidence'],
    ]);
    expect(goldKeys(paths).size).toBe(15);
    expect([...goldKeys(paths)].some((k) => labels.has(k))).toBe(false);

    // Re-import is idempotent: no duplicate llm_agreed lines.
    const before = readFileSync(paths.labeled, 'utf8');
    importPrelabels(paths, files.filter((f) => f !== broken), { spotCheck: 0 });
    expect(readFileSync(paths.labeled, 'utf8')).toBe(before);
  });

  it('a spot-check share audits would-be auto rows instead', () => {
    const dir = seedPrivateDir();
    exportBatches(dir, { batchSize: 50, seed: 2, limit: 0, goldPerPlatform: 0 });
    const q = new Map(readJsonl<QueueRecord>(dir.queue).map((x) => [x.ckey, x]));
    for (const b of batchInputs(dir)) {
      const lines = b.items.map((i) => JSON.stringify({ ckey: i.ckey, label: q.get(i.ckey)!.level === 'low' ? 'human' : 'scam_bot', confidence: 'high', reason: 'r' }));
      writeFileSync(join(dir.prelabelBatches, `${b.name}.output.jsonl`), `${lines.join('\n')}\n`);
    }
    const s = importPrelabels(dir, readdirSync(dir.prelabelBatches).filter((f) => f.endsWith('.output.jsonl')).map((f) => join(dir.prelabelBatches, f)), { spotCheck: 1 });
    expect(s.routes.auto).toBe(0);
    expect(s.autoAccepted).toBe(0);
    expect(readJsonl<AuditRecord>(dir.auditQueue).every((a) => a.auditReason === 'spot-check')).toBe(true);
  });

  it('default labeling skips gold; --gold is strictly blind and tagged human_gold', () => {
    const gold = goldKeys(paths);
    const def = loadSession(paths);
    expect(def.queue.some((q) => gold.has(q.ckey))).toBe(false);

    const s = loadSession(paths, 'gold', 3);
    expect(s.queue.map((q) => q.ckey).sort()).toEqual([...gold].sort());
    expect(render(s, false)).toContain('GOLD');
    expect(render(s, false)).toContain('hidden (gold labels are blind)');
    expect(applyKey(s, 'v')).toBe('ignored');
    expect(render(s, false)).not.toMatch(/trust \d|why audited|LLM: {2,}/);
    for (let item = current(s); item; item = current(s)) applyKey(s, item.text === SCAM ? 's' : 'h');
    const labels = labelsByCkey(paths.labeled);
    for (const k of gold) expect(labels.get(k)!.labelSource).toBe('human_gold');
    // Undo only reaches this mode's labels.
    expect(applyKey(s, 'b')).toBe('undone');
    expect(applyKey(loadSession(paths, 'audit'), 'b')).toBe('ignored');
    const again = loadSession(paths, 'gold', 3);
    applyKey(again, current(again)!.text === SCAM ? 's' : 'h');
  });

  it('--audit shows the LLM and engine only on peek, saves human_audit, and beats llm_agreed', () => {
    const s = loadSession(paths, 'audit');
    expect(s.queue).toHaveLength(3);
    const first = current(s)!;
    expect(first.ckey).toBe(special.disagree);
    expect(render(s, false)).toContain('Engine & LLM: hidden');
    expect(render(s, false)).not.toContain('Test reason.');
    expect(applyKey(s, 'v')).toBe('peek');
    const peeked = render(s, false);
    expect(peeked).toContain('LLM:    scam_bot (high) · Test reason. · why audited: disagree');
    expect(peeked).toMatch(/Engine: trust \d+/);
    while (current(s)) applyKey(s, 'h');
    const labels = labelsByCkey(paths.labeled);
    for (const k of Object.values(special)) {
      expect(labels.get(k)!.labelSource).toBe('human_audit');
      expect(labels.get(k)!.label).toBe('human');
    }
    // A later llm_agreed line never overrides a human decision.
    const human = labels.get(special.disagree)!;
    writeFileSync(paths.labeled, `${readFileSync(paths.labeled, 'utf8')}${JSON.stringify({ ...human, label: 'bot', labelSource: 'llm_agreed' })}\n`);
    expect(labelsByCkey(paths.labeled).get(special.disagree)!.labelSource).toBe('human_audit');
    expect(applyKey(loadSession(paths), 'b')).toBe('ignored'); // last line is llm_agreed: not undoable
  });

  it('after gold labeling, gold rows go out (blind) for kappa and come back as reference', () => {
    const gold = goldKeys(paths);
    const result = exportBatches(paths, { batchSize: 100, seed: 3, limit: 0, goldPerPlatform: 3 });
    expect(result.goldForKappa).toBe(gold.size);
    const last = batchInputs(paths).at(-1)!;
    expect(last.items.every((i) => gold.has(i.ckey))).toBe(true);
    const labels = labelsByCkey(paths.labeled);
    // The fake LLM gets every gold comment right except one human it calls a scam.
    let wrong = '';
    const lines = last.items.map((i) => {
      const truth = labels.get(i.ckey)!.label;
      let label = truth === 'bot' ? 'scam_bot' : 'human';
      if (!wrong && truth === 'human') {
        wrong = i.ckey;
        label = 'scam_bot';
      }
      return JSON.stringify({ ckey: i.ckey, label, confidence: 'high', reason: 'r' });
    });
    const file = join(paths.prelabelBatches, `${last.name}.output.jsonl`);
    writeFileSync(file, `${lines.join('\n')}\n`);
    const s = importPrelabels(paths, [file], { spotCheck: 0 });
    expect(s.routes.reference).toBeGreaterThanOrEqual(gold.size);
    expect(readPrelabels(paths).get(wrong)!.route).toBe('reference');
    // Gold labels are untouched by the import.
    expect(labelsByCkey(paths.labeled).get(wrong)!.labelSource).toBe('human_gold');
    expect([...gold].every((k) => exportedKeys(paths).has(k))).toBe(true);

    const report = computeAgreement(readPrelabels(paths), labelsByCkey(paths.labeled));
    expect(report.pairs).toBe(gold.size);
    expect(report.matrix.bot.human).toBe(1);
    expect(report.highConfidenceBotOnHuman).toBe(1);
    expect(report.byConfidence.high.n).toBe(gold.size);
    expect(report.binaryKappa).not.toBeNull();
    expect(report.binaryKappa!).toBeLessThan(1);
  });

  it('the holdout only ever holds human-verified rows, with threads kept whole', () => {
    const result = buildSplits(paths, { seed: 7, force: false, minLabels: 1000, allowSmall: true });
    const all = [...result.splits.train, ...result.splits.val, ...result.splits.holdout];
    expect(result.splits.holdout.length).toBeGreaterThan(0);
    expect(result.splits.holdout.every(isHumanVerified)).toBe(true);
    expect(result.manifest.labelSources.holdout.llm_agreed ?? 0).toBe(0);
    expect([...result.splits.train, ...result.splits.val].some((r) => r.labelSource === 'llm_agreed')).toBe(true);
    const owner = new Map<string, string>();
    for (const r of all) {
      expect(owner.get(r.threadId) ?? r.split).toBe(r.split);
      owner.set(r.threadId, r.split);
    }
    // llm_agreed rows that share a thread with holdout humans are used nowhere.
    const holdoutThreads = new Set(result.splits.holdout.map((r) => r.threadId));
    const llmTotal = [...labelsByCkey(paths.labeled).values()].filter((l) => l.labelSource === 'llm_agreed' && l.label !== 'uncertain').length;
    const llmPlaced = all.filter((r) => r.labelSource === 'llm_agreed').length;
    expect(llmPlaced + result.manifest.llmHeldBack).toBe(llmTotal);
    expect(all.some((r) => r.labelSource === 'llm_agreed' && holdoutThreads.has(r.threadId))).toBe(false);
  });

  it('refuses to reuse a frozen holdout that somehow holds an llm_agreed row', () => {
    const file = join(paths.splits, 'holdout.jsonl');
    const rows = readJsonl<SplitRecord>(file);
    writeFileSync(file, `${[...rows, { ...rows[0]!, ckey: 'tampered', labelSource: 'llm_agreed' }].map((r) => JSON.stringify(r)).join('\n')}\n`);
    expect(() => buildSplits(paths, { seed: 7, force: false, minLabels: 1, allowSmall: true })).toThrow(/unreviewed llm_agreed/);
    const rebuilt = buildSplits(paths, { seed: 8, force: true, minLabels: 1, allowSmall: true });
    expect(rebuilt.splits.holdout.every(isHumanVerified)).toBe(true);
  });

  it('counts only human-verified labels toward the minimum for a new holdout', () => {
    const dir = privatePaths(tempDir('sg-min-'));
    const base = readJsonl<LabeledRecord>(paths.labeled).find((l) => l.labelSource === 'llm_agreed')!;
    const rows = Array.from({ length: 5 }, (_, i) => ({ ...base, id: `x${i}`, ckey: `x${i}`, threadId: `t${i}` }));
    mkdirSync(dir.dir, { recursive: true });
    writeFileSync(dir.labeled, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`);
    expect(() => buildSplits(dir, { seed: 1, force: false, minLabels: 3, allowSmall: false })).toThrow(/only 0 holdout-eligible/);
  });
});

describe("Cohen's kappa", () => {
  it('matches hand-computed values', () => {
    const m = emptyMatrix();
    m.human.human = 20;
    m.human.bot = 5;
    m.bot.human = 10;
    m.bot.bot = 15;
    // po = 0.7, pe = 0.5·0.6 + 0.5·0.4 = 0.5 → κ = 0.4
    expect(cohenKappa(m, ['human', 'bot'])).toBeCloseTo(0.4, 10);
    expect(cohenKappa(emptyMatrix())).toBeNull();
    const perfect = emptyMatrix();
    perfect.human.human = 3;
    perfect.bot.bot = 2;
    expect(cohenKappa(perfect)).toBe(1);
    const allOne = emptyMatrix();
    allOne.human.human = 4;
    expect(cohenKappa(allOne)).toBeNull(); // chance agreement is 1
  });
});

describe('toolkit files stay out of the default eval', () => {
  it('no prelabel / audit / batch file is read as a CI dataset', async () => {
    const { listJsonl } = await import('../eval/run');
    const files = listJsonl('eval/datasets').map((f) => f.replace(/\\/g, '/'));
    expect(files.some((f) => /prelabel|audit-queue/.test(f))).toBe(false);
    expect(existsSync('eval/datasets/adversarial-probe.jsonl')).toBe(true);
  });
});
