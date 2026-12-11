/**
 * Snapshot → eval parity: what the browser scores, eval scores. Plus the
 * collection side: yt-dlp / Arctic Shift parsers, provenance, and the
 * holdout rules that keep off-surface and pre-moderation rows out.
 * Synthetic data in temp folders only; no network.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  buildSnapshot,
  coordinatePage,
  normalizeUsername,
  pageKindOf,
  runDetection,
  scoreComments,
  snapshotLink,
  type DetectionResult,
  type ExtractedData,
} from '../src/core';
import { getJson, type FetchLike } from '../eval/fetch-common';
import { fetchThread, parsePostId, redditSnapshot, renderRedditMarkdown, unescapeHtml, type ArcticNode } from '../eval/fetch-reddit';
import { steamSnapshot } from '../eval/fetch-steam';
import { bareHandle, FatalFetchError, runYtDlp, YTDLP_EXTRACTOR_ARGS, youtubeSnapshot, ytdlpArgs, ytdlpSnapshot, type YtDlpInfo } from '../eval/fetch-youtube';
import { ingest } from '../eval/ingest';
import { computeMetrics } from '../eval/metrics';
import { toExportItem } from '../eval/prelabel';
import {
  authorHashOf,
  loadRawPages,
  loadSalt,
  privatePaths,
  readJsonl,
  type LabeledRecord,
  type PoolRecord,
  type PrivatePaths,
  type SplitRecord,
} from '../eval/private-data';
import { evaluatePrivateDataset, scoreRawPage } from '../eval/private-score';
import { scoreRecords, toMarkdown, type LoadedRecord } from '../eval/run';
import { buildSplits, holdoutExclusion } from '../eval/split';
import type { Prediction } from '../eval/types';

const dirs: string[] = [];
const tempPaths = (prefix: string): PrivatePaths => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return privatePaths(d);
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const writeRaw = (paths: PrivatePaths, name: string, snap: unknown) => {
  const file = join(paths.raw, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(snap));
};

// The three signals that need more than the comment text

const PAGE = 'https://www.youtube.com/watch?v=abcdefghijk&t=3';
const yt = (username: string, content: string, extra: Partial<ExtractedData> = {}): ExtractedData => ({
  username,
  content,
  platform: 'youtube',
  url: PAGE,
  ...extra,
});
const CREATOR = yt('Marques Brownlee', '', { content: null, profileLink: 'https://www.youtube.com/@mkbhd' });
const COMMENTS: ExtractedData[] = [
  yt('@viewer_one', 'Great review, the camera section was really useful'),
  yt('@viewer_two', 'Battery life numbers match what I saw on mine'),
  // Disguised link: the text says paypal.com, the anchor opens another site.
  yt('@pay_helper', 'Verify your refund here paypal.com', {
    links: [{ text: 'paypal.com', href: 'https://evil-pay.example/login?session=abc123#frag' }],
  }),
  // Anchor-only lookalike: nothing in the text, only in the href.
  yt('@trade_bot', 'sent you my trade offer, accept fast', {
    links: [{ text: 'my trade offer', href: 'https://steamcomrnunity.com/tradeoffer/new?partner=1&token=x' }],
  }),
  // Creator impersonation through the creator's HANDLE (display name differs).
  yt('@mkbhd.giveaway', 'You won! claim your prize now'),
];

const flagsOf = (r: DetectionResult | undefined) => r?.flags ?? [];
const has = (r: DetectionResult | undefined, prefix: string) => flagsOf(r).some((f) => f.startsWith(prefix));

function livePage(comments: ExtractedData[], primary: ExtractedData) {
  const primaryResult = runDetection(primary);
  const map = scoreComments(comments, primaryResult);
  coordinatePage(map, [...comments, primary], 'youtube', primaryResult);
  return map;
}

describe('snapshot → eval parity for link and creator-handle signals', () => {
  const live = livePage(COMMENTS, CREATOR);

  it('the live pipeline fires all three signals (fixture sanity)', () => {
    expect(has(live.get('pay_helper'), 'Disguised link')).toBe(true);
    expect(has(live.get('trade_bot'), 'Lookalike domain (steamcomrnunity.com)')).toBe(true);
    expect(has(live.get('mkbhd.giveaway'), 'Creator impersonation')).toBe(true);
  });

  it('buildSnapshot keeps links (query / fragment stripped) and only the bare creator handle', () => {
    const snap = buildSnapshot({ platform: 'youtube', url: PAGE, comments: COMMENTS, primary: CREATOR, now: new Date('2026-12-06T00:00:00Z') });
    const json = JSON.stringify(snap);
    expect(snap.pageKind).toBe('watch');
    expect(snap.primary).toMatchObject({ username: 'Marques Brownlee', handle: 'mkbhd' });
    expect(snap.comments[2]!.links).toEqual([{ text: 'paypal.com', href: 'https://evil-pay.example/login' }]);
    expect(snap.comments[3]!.links).toEqual([{ text: 'my trade offer', href: 'https://steamcomrnunity.com/tradeoffer/new' }]);
    for (const leak of ['session=abc123', 'frag', 'token=x', 'partner=1', 'youtube.com/@mkbhd', 'abcdefghijk', 'profileLink']) {
      expect(json).not.toContain(leak);
    }
    expect(snap.comments.every((c) => !('handle' in c))).toBe(true);
  });

  it('raw snapshot → loadRawPages → scoreRawPage scores exactly like the browser', () => {
    const paths = tempPaths('sg-parity-');
    const salt = loadSalt(paths);
    writeRaw(paths, 'youtube/page.json', buildSnapshot({ platform: 'youtube', url: PAGE, comments: COMMENTS, primary: CREATOR }));
    const [page] = loadRawPages(paths, salt).pages;
    const scored = scoreRawPage(page!, salt);
    for (const c of COMMENTS) {
      const evalResult = scored.get(authorHashOf(salt, c.username));
      const liveResult = live.get(normalizeUsername(c.username));
      expect(evalResult?.flags, c.username!).toEqual(liveResult?.flags);
      expect(evalResult?.trustScore, c.username!).toBe(liveResult?.trustScore);
    }
    expect(has(scored.get(authorHashOf(salt, '@pay_helper')), 'Disguised link')).toBe(true);
    expect(has(scored.get(authorHashOf(salt, '@trade_bot')), 'Lookalike domain')).toBe(true);
    expect(has(scored.get(authorHashOf(salt, '@mkbhd.giveaway')), 'Creator impersonation')).toBe(true);
  });

  it('JSONL eval records (toExtracted) carry links and the creator handle too', () => {
    const records: LoadedRecord[] = [
      { id: 'op', file: 'f', pageId: 'p', platform: 'youtube', username: 'Marques Brownlee', content: null, isOp: true, profileHandle: 'mkbhd', label: null, source: 's' },
      ...COMMENTS.map((c, i) => ({
        id: `c${i}`,
        file: 'f',
        pageId: 'p',
        platform: 'youtube',
        username: c.username,
        content: c.content,
        ...(c.links ? { links: c.links } : {}),
        label: null,
        source: 's',
      })),
    ];
    const byUser = new Map(scoreRecords(records).map(({ record, result }) => [record.username, result]));
    expect(has(byUser.get('@pay_helper'), 'Disguised link')).toBe(true);
    expect(has(byUser.get('@trade_bot'), 'Lookalike domain')).toBe(true);
    expect(has(byUser.get('@mkbhd.giveaway'), 'Creator impersonation')).toBe(true);
    // Without the handle (the old eval), the impersonator slipped through.
    const noHandle = new Map(scoreRecords(records.map((r) => (r.isOp ? { ...r, profileHandle: undefined } : r))).map(({ record, result }) => [record.username, result]));
    expect(has(noHandle.get('@mkbhd.giveaway'), 'Creator impersonation')).toBe(false);
  });

  it('API-only fields in a raw file never reach scoring or the pool', () => {
    const paths = tempPaths('sg-apionly-');
    const snap = buildSnapshot({ platform: 'reddit', url: 'https://www.reddit.com/r/x/comments/abc/t/', comments: [
      { username: 'alice', content: 'Totally normal comment about the topic at hand', platform: 'reddit', url: 'x' },
      { username: 'bob', content: 'Another ordinary reply with some thoughts', platform: 'reddit', url: 'x' },
      { username: 'carol', content: 'I agree with both of you on this one', platform: 'reddit', url: 'x' },
    ] });
    const tampered = {
      ...snap,
      comments: snap.comments.map((c) => ({
        ...c,
        metadata: { accountAge: 1, followerCount: 1, followingCount: 500 },
        score: 99,
        ups: 5,
        author_flair_text: 'flair',
        removed_by_category: 'moderator',
        author_is_uploader: true,
        is_submitter: true,
      })),
    };
    writeRaw(paths, 'reddit/x.json', tampered);
    ingest(paths);
    const text = readFileSync(paths.pool, 'utf8');
    for (const k of ['accountAge', 'followerCount', 'removed_by_category', 'author_flair', 'is_submitter', 'author_is_uploader', '"ups"']) {
      expect(text).not.toContain(k);
    }
    const pool = readJsonl<PoolRecord>(paths.pool);
    expect(pool).toHaveLength(3);
    expect(pool.every((r) => !r.flags.some((f) => /Account less than|follower/i.test(f)))).toBe(true);
    expect(pool.every((r) => r.source === 'extension' && r.surface === 'on-surface' && r.pageKind === 'post')).toBe(true);
  });
});

describe('snapshot → eval parity for self-reply monologues', () => {
  const comments: ExtractedData[] = [
    yt('@portfolio_guide', 'I started with $2,000 and she helped me understand the process', {
      commentId: 'c0',
      threadId: 'c0',
    }),
    yt('@portfolio_guide', 'My account reached $15,000 in three weeks', {
      commentId: 'c1',
      parentId: 'c0',
      threadId: 'c0',
    }),
    yt('@portfolio_guide', 'She’s only on Telegrams if you need the details', {
      commentId: 'c2',
      parentId: 'c0',
      threadId: 'c0',
    }),
  ];

  it('raw snapshot rescoring keeps the browser account verdict', () => {
    const live = scoreComments(comments).get('portfolio_guide')!;
    const paths = tempPaths('sg-monologue-parity-');
    const salt = loadSalt(paths);
    writeRaw(paths, 'youtube/monologue.json', buildSnapshot({ platform: 'youtube', url: PAGE, comments }));
    const [page] = loadRawPages(paths, salt).pages;
    const evaluated = scoreRawPage(page!, salt).get(authorHashOf(salt, '@portfolio_guide'))!;
    expect(evaluated.trustScore).toBe(live.trustScore);
    expect(evaluated.flags).toEqual(live.flags);
    expect(evaluated.suspicionLevel).toBe('high');
  });
});

describe('page kind and link sanitizing', () => {
  it.each([
    ['youtube', 'https://www.youtube.com/watch?v=x', 'watch'],
    ['youtube', 'https://www.youtube.com/shorts/abc', 'short'],
    ['youtube', 'https://www.youtube.com/@mkbhd/videos', 'channel'],
    ['twitter', 'https://x.com/someone/status/123', 'tweet'],
    ['twitter', 'https://x.com/someone', 'profile'],
    ['twitter', 'https://x.com/home', 'other'],
    ['reddit', 'https://www.reddit.com/r/pics/comments/abc/title/', 'post'],
    ['reddit', 'https://www.reddit.com/r/pics/', 'subreddit'],
    ['reddit', 'https://old.reddit.com/user/someone', 'profile'],
    ['tiktok', 'https://www.tiktok.com/@user/video/123', 'video'],
    ['tiktok', 'https://www.tiktok.com/@user', 'profile'],
    ['steam', 'https://steamcommunity.com/app/440/discussions/0/123/', 'discussion'],
    ['steam', 'https://steamcommunity.com/id/someone/', 'profile'],
    ['steam', 'https://steamcommunity.com/sharedfiles/filedetails/?id=1', 'workshop'],
    ['steam', 'https://steamcommunity.com/id/x/recommended/440/', 'review'],
    ['youtube', 'not a url', 'other'],
  ])('%s %s → %s', (platform, url, kind) => {
    expect(pageKindOf(platform, url)).toBe(kind);
  });

  it('drops query, fragment, credentials and non-web links', () => {
    expect(snapshotLink({ text: 't', href: 'https://user:pw@evil.example:8443/a/b?q=1#x' })).toEqual({ text: 't', href: 'https://evil.example:8443/a/b' });
    expect(snapshotLink({ text: 't', href: 'javascript:alert(1)' })).toBeNull();
    expect(snapshotLink({ text: 't', href: 'not a url' })).toBeNull();
  });
});

// yt-dlp

const INFO: YtDlpInfo = {
  id: 'abcdefghijk',
  title: 'Phone review',
  channel: 'Marques Brownlee',
  uploader_id: '@mkbhd',
  uploader_url: 'https://www.youtube.com/@mkbhd',
  original_url: 'https://www.youtube.com/shorts/abcdefghijk',
  comments: [
    { id: 'A', parent: 'root', author: '@alice', text: 'Great review', _time_text: '2 hours ago', timestamp: 1796500000 },
    { id: 'B', parent: 'root', author: '@bob', text: 'Which case is that?', _time_text: '1 hour ago (edited)', timestamp: 1796503600 },
    { id: 'A.r1', parent: 'A', author: '@mkbhd', text: 'Thanks!', _time_text: '1 hour ago', timestamp: 1796503600 },
    { id: 'A.r2', parent: 'A', author: '@carol', text: 'agreed', _time_text: '30 minutes ago' },
    { id: 'C', parent: 'root', author: '', text: 'no author' },
  ] as YtDlpInfo['comments'],
};
// Fields yt-dlp emits that must never reach a snapshot.
for (const c of INFO.comments!) Object.assign(c, { like_count: 7, author_is_uploader: c.author === '@mkbhd', is_pinned: false, is_favorited: true, author_id: 'UCxyz' });

describe('yt-dlp', () => {
  it('maps channel + @handle to the page author, parent to parentId, _time_text to timestamp, title to pageTitle', () => {
    const snap = ytdlpSnapshot(INFO, 'relative', new Date('2026-12-06T12:00:00Z'));
    expect(snap.primary).toEqual({ username: 'Marques Brownlee', content: null, handle: 'mkbhd' });
    expect(snap.eval).toEqual({ source: 'yt-dlp', surface: 'on-surface', pageTitle: 'Phone review' });
    expect(snap.pageKind).toBe('short');
    expect(snap.comments.map((c) => [c.username, c.commentId, c.parentId ?? null, c.threadId, c.timestamp])).toEqual([
      ['@alice', 'c1', null, 'c1', '2 hours ago'],
      ['@mkbhd', 'c2', 'c1', 'c1', '1 hour ago'],
      ['@carol', 'c3', 'c1', 'c1', '30 minutes ago'],
      ['@bob', 'c4', null, 'c4', '1 hour ago (edited)'],
    ]);
    const json = JSON.stringify(snap);
    for (const k of ['like_count', 'author_is_uploader', 'is_pinned', 'is_favorited', 'author_id', 'UCxyz']) expect(json).not.toContain(k);
    expect(ytdlpSnapshot(INFO, 'iso', new Date()).comments[0]!.timestamp).toBe(new Date(1796500000 * 1000).toISOString());
    expect(ytdlpSnapshot(INFO, 'none', new Date()).comments[0]).not.toHaveProperty('timestamp');
  });

  it('handles from @ids or channel URLs, never from legacy channel ids', () => {
    expect(bareHandle('@mkbhd')).toBe('mkbhd');
    expect(bareHandle('UCBJycsmduvYEL83R_U4JriQ', 'https://www.youtube.com/@mkbhd')).toBe('mkbhd');
    expect(bareHandle('UCBJycsmduvYEL83R_U4JriQ', 'https://www.youtube.com/channel/UCBJ')).toBeUndefined();
  });

  it('runs yt-dlp with the agreed arguments and explains a missing binary', async () => {
    const outDir = tempPaths('sg-ytdlp-').dir;
    const args = ytdlpArgs('abcdefghijk', outDir);
    expect(args).toEqual(expect.arrayContaining(['--skip-download', '--write-comments', '--write-info-json', '--extractor-args', YTDLP_EXTRACTOR_ARGS]));
    expect(YTDLP_EXTRACTOR_ARGS).toBe('youtube:max_comments=150,100,50,10;comment_sort=top');
    const missing = runYtDlp('abcdefghijk', { bin: 'nope', outDir, spawner: async () => ({ code: null, error: Object.assign(new Error('x'), { code: 'ENOENT' }) }) });
    await expect(missing).rejects.toBeInstanceOf(FatalFetchError);
    const ok = await runYtDlp('abcdefghijk', {
      bin: 'yt-dlp',
      outDir,
      spawner: async (_bin, a) => {
        writeFileSync(join(a[a.indexOf('-P') + 1]!, 'abcdefghijk.info.json'), JSON.stringify(INFO));
        return { code: 0 };
      },
    });
    expect(ok).toBe(join(outDir, 'abcdefghijk.info.json'));
  });

  it('API path: subject text null, textDisplay preferred', () => {
    const snap = youtubeSnapshot(
      { id: 'v', title: 'T', channelTitle: 'Chan', handle: 'chan' },
      [{ id: 't', snippet: { topLevelComment: { id: 't', snippet: { authorDisplayName: '@a', textDisplay: 'shown text', textOriginal: 'raw *source*' } } } }],
      new Map(),
      'none',
      new Date(),
    );
    expect(snap.primary).toEqual({ username: 'Chan', content: null, handle: 'chan' });
    expect(snap.comments[0]!.content).toBe('shown text');
    expect(snap.eval?.source).toBe('youtube-api');
  });
});

// Arctic Shift

describe('Reddit markdown → visible text + links', () => {
  it('renders links, autolinks and markup the way the page shows them', () => {
    const r = renderRedditMarkdown(
      [
        '&gt; quoted **bold** and *it* and ~~gone~~ text',
        '',
        'Check [paypal.com](https://evil.example/login?ref=1 "title") and https://site.example/a?b=c.',
        '* list item with `code *not italic*` and \\*escaped\\*',
        'Spoiler >!secret!< see r/CryptoCurrency or u/someone ^(tiny) ^up',
        '&amp;#x200B; snake_case_word &#x200B;stays',
        '![gif](giphy|abc)',
      ].join('\n'),
    );
    expect(r.text).toBe(
      [
        'quoted bold and it and gone text',
        '',
        'Check paypal.com and https://site.example/a?b=c.',
        'list item with code *not italic* and *escaped*',
        'Spoiler secret see r/CryptoCurrency or u/someone tiny up',
        'snake_case_word stays',
      ].join('\n'),
    );
    expect(r.links).toEqual([
      { text: 'paypal.com', href: 'https://evil.example/login' },
      { text: 'https://site.example/a?b=c', href: 'https://site.example/a' },
      { text: 'r/CryptoCurrency', href: 'https://www.reddit.com/r/CryptoCurrency' },
      { text: 'u/someone', href: 'https://www.reddit.com/user/someone' },
    ]);
  });

  it('unescapes entities', () => {
    expect(unescapeHtml('a &amp; b &lt;c&gt; &quot;d&quot; &#39;e&#39; &#x1F600;')).toBe('a & b <c> "d" \'e\' 😀');
  });

  it('parses post ids and URLs', () => {
    expect(parsePostId('1yc788s')).toBe('1yc788s');
    expect(parsePostId('t3_1yc788s')).toBe('1yc788s');
    expect(parsePostId('https://www.reddit.com/r/CryptoCurrency/comments/1yc788s/who_on_here/')).toBe('1yc788s');
    expect(parsePostId('old.reddit.com/r/x/comments/1yc788s')).toBe('1yc788s');
    expect(parsePostId('https://redd.it/1yc788s')).toBe('1yc788s');
    expect(parsePostId('https://example.com/comments/1yc788s')).toBeNull();
  });
});

const t1 = (id: string, author: string, body: string, parent: string, created: number, retrieved: number, replies: ArcticNode[] = []): ArcticNode => ({
  kind: 't1',
  data: {
    id,
    author,
    body,
    parent_id: parent,
    created_utc: created,
    retrieved_on: retrieved,
    replies: replies.length ? { data: { children: replies } } : '',
    // Fields that must never be read.
    ...({ score: 50, removed_by_category: 'moderator', author_flair_text: 'f', is_submitter: true, distinguished: 'moderator' } as object),
  },
});

const TREE: ArcticNode[] = [
  t1('a', 'alice', 'Top comment with [link](https://x.example/p?u=1)', 't3_p', 1000, 1010, [
    t1('b', 'bob', '[removed]', 't1_a', 1100, 1105, [t1('c', 'carol', 'Reply under a removed comment', 't1_b', 1200, 9000)]),
    { kind: 'more', data: { id: 'm' } as ArcticNode['data'] },
  ]),
  t1('d', '[deleted]', 'body of a deleted account', 't3_p', 1300, 9000),
  t1('e', 'erin', 'Late captured comment', 't3_p', 1400, 1400 + 7200),
];

describe('Arctic Shift → snapshot', () => {
  it('skips deleted / removed / more, keeps reply places, tags capture lag, never reads moderation fields', () => {
    const snap = redditSnapshot({ id: 'p', author: 'op_user', title: 'Q &amp; A thread', selftext: 'Body with **markup**' }, TREE, 'none', new Date());
    expect(snap.primary).toEqual({ username: 'op_user', content: 'Body with markup', handle: 'op_user' });
    expect(snap.eval).toEqual({ source: 'arctic-shift', surface: 'on-surface', pageTitle: 'Q & A thread' });
    expect(snap.pageKind).toBe('post');
    expect(snap.comments.map((c) => [c.username, c.commentId, c.parentId ?? null, c.threadId, c.captureLagSec])).toEqual([
      ['alice', 'c1', null, 'c1', 10],
      ['carol', 'c3', 'c2', 'c1', 7800],
      ['erin', 'c5', null, 'c5', 7200],
    ]);
    expect(snap.comments[0]!.links).toEqual([{ text: 'link', href: 'https://x.example/p' }]);
    const json = JSON.stringify(snap);
    for (const k of ['removed_by_category', 'flair', 'is_submitter', 'distinguished', '"score"', '[removed]', '[deleted]']) expect(json).not.toContain(k);
  });

  it('fetches one thread per id with 422 "slow down" retried', async () => {
    const seen: string[] = [];
    let n422 = 0;
    const fetch: FetchLike = async (url) => {
      seen.push(url);
      const body = url.includes('/posts/ids')
        ? { data: [{ id: 'p', author: 'op_user', title: 'T', selftext: '' }] }
        : n422++ === 0
          ? { data: null, error: 'Timeout. Maybe slow down a bit' }
          : { data: TREE };
      const status = url.includes('/comments/tree') && n422 === 1 ? 422 : 200;
      return { status, headers: { get: () => null }, text: async () => JSON.stringify(body) };
    };
    const snap = await fetchThread('p', { fetch, delayMs: 0, max: 100, timestamps: 'iso', backoff: () => 0 });
    expect(snap.comments).toHaveLength(3);
    expect(seen.filter((u) => u.includes('/comments/tree?link_id=t3_p&limit=100'))).toHaveLength(2);
    expect(seen.some((u) => /search/.test(u))).toBe(false);
    expect(snap.comments[0]!.timestamp).toBe(new Date(1000 * 1000).toISOString());
    await expect(getJson('https://x/y', { fetch: async () => ({ status: 422, headers: { get: () => null }, text: async () => '{}' }), delayMs: 0, retries: 2 })).rejects.toThrow(/422/);
  });
});

// Provenance through ingest, eval and split

describe('provenance', () => {
  const paths = tempPaths('sg-prov-');
  const now = new Date('2026-12-06T12:00:00Z');

  it('ingest carries source / surface / pageKind / pageTitle / captureLagSec into the pool, never into prompts', () => {
    const salt = loadSalt(paths);
    writeRaw(paths, 'reddit/arctic.json', redditSnapshot({ id: 'p', author: 'op_user', title: 'Thread title', selftext: '' }, TREE, 'none', now));
    writeRaw(paths, 'steam/s.json', steamSnapshot({ id: 440, name: 'Team Fortress 2' }, [1, 2].map((i) => ({ recommendationid: `${i}`, author: { steamid: `${i}` }, review: `Fun game number ${i}` })), salt, 'none', now));
    writeRaw(paths, 'yt/browser.json', buildSnapshot({ platform: 'youtube', url: PAGE, comments: COMMENTS, primary: CREATOR, now }));
    ingest(paths);
    const pool = readJsonl<PoolRecord>(paths.pool);
    const arctic = pool.filter((r) => r.source === 'arctic-shift');
    expect(arctic.map((r) => r.captureLagSec).sort((a, b) => a! - b!)).toEqual([10, 7200, 7800]);
    expect(arctic.every((r) => r.surface === 'on-surface' && r.pageKind === 'post' && r.pageTitle === 'Thread title' && r.threadTitle === 'Thread title')).toBe(true);
    const steam = pool.filter((r) => r.platform === 'steam');
    expect(steam.every((r) => r.source === 'steam-reviews' && r.surface === 'off-surface' && r.pageKind === 'review')).toBe(true);
    const browser = pool.filter((r) => r.platform === 'youtube');
    expect(browser.every((r) => r.source === 'extension' && r.pageKind === 'watch' && r.pageTitle === undefined)).toBe(true);
    expect(browser.find((r) => r.text.includes('paypal.com'))!.flags.join()).toMatch(/Disguised link/);

    const item = JSON.stringify(toExportItem({ ...arctic[0]!, stratum: 'random' }));
    for (const k of ['source', 'surface', 'captureLagSec', 'pageKind', 'pageTitle', 'arctic']) expect(item).not.toContain(k);
  });

  it('eval reports by collection source and page kind', () => {
    const pool = readJsonl<PoolRecord>(paths.pool);
    const labeled: LabeledRecord[] = pool.map((r) => ({ ...r, stratum: 'random', label: r.text.includes('paypal') ? 'bot' : 'human', labeledAt: now.toISOString() }));
    const file = join(paths.dir, 'labeled-test.jsonl');
    writeFileSync(file, `${labeled.map((r) => JSON.stringify(r)).join('\n')}\n`);
    const { report } = evaluatePrivateDataset(file, paths);
    const t = report.metrics.thresholds[0]!;
    expect(report.commentMetrics?.thresholds[0]).toBeDefined();
    expect(report.dataset.labeledAccounts).toBe(report.predictions.length);
    expect(Object.keys(t.byDataSource ?? {}).sort()).toEqual(['arctic-shift', 'extension', 'steam-reviews']);
    expect(Object.keys(t.byPageKind ?? {}).sort()).toEqual(['post', 'review', 'watch']);
    expect(toMarkdown(report)).toMatch(/collected via: arctic-shift[\s\S]*page kind: review/);
  });

  it('the default CI metrics shape is unchanged (no provenance keys without provenance)', () => {
    const preds: Prediction[] = [{ id: 'a', label: 'bot', platform: 'youtube', source: 'synthetic', trustScore: 10, suspicionLevel: 'high', flags: [] }];
    const m = computeMetrics(preds);
    expect(m.thresholds[0]).not.toHaveProperty('byDataSource');
    expect(m.thresholds[0]).not.toHaveProperty('byPageKind');
  });
});

describe('holdout eligibility', () => {
  it('excludes llm_agreed, off-surface and early-capture Arctic Shift rows', () => {
    expect(holdoutExclusion({ labelSource: 'human_gold' })).toBeNull();
    expect(holdoutExclusion({ labelSource: 'llm_agreed' })).toBe('llm_agreed');
    expect(holdoutExclusion({ surface: 'off-surface', source: 'steam-reviews' })).toBe('off-surface');
    expect(holdoutExclusion({ source: 'arctic-shift', captureLagSec: 30 })).toBe('early-capture');
    expect(holdoutExclusion({ source: 'arctic-shift', captureLagSec: 3600 })).toBeNull();
    expect(holdoutExclusion({ source: 'arctic-shift', captureLagSec: 3600 }, 7200)).toBe('early-capture');
    expect(holdoutExclusion({ source: 'yt-dlp', captureLagSec: 0 })).toBeNull();
  });

  it('split: holdout on-surface + moderated only, val human-verified only, threads whole', () => {
    const paths = tempPaths('sg-hold-');
    const rows: LabeledRecord[] = [];
    let n = 0;
    const row = (threadId: string, extra: Partial<LabeledRecord>): void => {
      const id = `r${n++}`;
      rows.push({ id, ckey: id, platform: 'reddit', threadId, label: n % 4 === 0 ? 'bot' : 'human', labelSource: 'human', ...extra } as LabeledRecord);
    };
    for (let t = 0; t < 30; t++) {
      for (let i = 0; i < 3; i++) row(`ext${t}`, { source: 'extension', surface: 'on-surface' });
      row(`ext${t}`, { source: 'extension', surface: 'on-surface', labelSource: 'llm_agreed' });
    }
    for (let t = 0; t < 8; t++) for (let i = 0; i < 3; i++) row(`steam${t}`, { platform: 'steam', source: 'steam-reviews', surface: 'off-surface', labelSource: 'human_gold' });
    for (let t = 0; t < 10; t++) {
      row(`arc${t}`, { source: 'arctic-shift', surface: 'on-surface', captureLagSec: 7200 });
      row(`arc${t}`, { source: 'arctic-shift', surface: 'on-surface', captureLagSec: 9000 });
      row(`arc${t}`, { source: 'arctic-shift', surface: 'on-surface', captureLagSec: 20 });
    }
    mkdirSync(paths.dir, { recursive: true });
    writeFileSync(paths.labeled, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`);

    const result = buildSplits(paths, { seed: 3, force: false, minLabels: 1, allowSmall: false });
    const { train, val, holdout } = result.splits;
    expect(holdout.length).toBeGreaterThan(0);
    expect(holdout.every((r) => holdoutExclusion(r) === null)).toBe(true);
    expect(holdout.some((r) => r.source === 'arctic-shift')).toBe(true); // late captures are eligible
    expect(val.every((r) => r.labelSource !== 'llm_agreed')).toBe(true);
    expect([...train, ...val].some((r) => r.surface === 'off-surface')).toBe(true);
    const owner = new Map<string, string>();
    for (const r of [...train, ...val, ...holdout]) {
      expect(owner.get(r.threadId) ?? r.split).toBe(r.split);
      owner.set(r.threadId, r.split);
    }
    const early = rows.filter((r) => r.captureLagSec === 20).length;
    const placedEarly = [...train, ...val].filter((r) => r.captureLagSec === 20).length;
    expect(placedEarly + result.manifest.ineligibleHeldBack).toBe(early);
    const llm = rows.filter((r) => r.labelSource === 'llm_agreed').length;
    expect(train.filter((r) => r.labelSource === 'llm_agreed').length + result.manifest.llmHeldBack).toBe(llm);
    expect(result.manifest.minCaptureLagSec).toBe(3600);

    // A frozen holdout that somehow holds an off-surface row is refused.
    const file = join(paths.splits, 'holdout.jsonl');
    const frozen = readJsonl<SplitRecord>(file);
    writeFileSync(file, `${[...frozen, { ...rows.find((r) => r.surface === 'off-surface')!, ckey: 'z', split: 'holdout' }].map((r) => JSON.stringify(r)).join('\n')}\n`);
    expect(() => buildSplits(paths, { seed: 3, force: false, minLabels: 1, allowSmall: false })).toThrow(/off-surface or early-capture/);
  });
});
