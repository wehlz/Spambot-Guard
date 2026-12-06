/**
 * `npm run eval:fetch:youtube -- <video id or URL> …` — pull public YouTube
 * comments through the YouTube Data API v3 into page snapshots.
 *
 *   YOUTUBE_API_KEY   from the environment or the git-ignored .env at the repo root
 *   videos            CLI args, or one per line in eval/datasets/private/youtube-urls.txt
 *
 * Per video: `videos.list` (title, channel = page author) and
 * `commentThreads.list` (top-level comments + inline replies, 100 per page),
 * written to eval/datasets/private/raw/youtube/youtube-<id>-<date>.json in
 * the popup's snapshot schema, so `npm run eval:ingest` picks them up as-is.
 *
 * Options:
 *   --max-comments N   top-level comments per video (default 500)
 *   --order relevance|time   relevance (default) matches the page's "Top comments"
 *   --full-replies     page through every reply (`comments.list`) instead of
 *                      the ≤5 the thread listing inlines; costs more quota
 *   --timestamps relative|iso|none   default relative ("3 hours ago"), what the DOM shows
 *   --delay-ms N       pause before each request (default 300)
 *   --file PATH        read videos from another list file
 *
 * Quota: every list call costs 1 unit (default 10,000 / day). Quota errors
 * stop the run; videos already written are kept.
 */
import { join } from 'node:path';
import type { PageSnapshot, SnapshotComment } from '../src/core';
import {
  envValue,
  formatTimestamp,
  getJson,
  HttpError,
  makeSnapshot,
  MAX_CONTENT_CHARS,
  parseTimestampMode,
  readListFile,
  splitArgs,
  writeSnapshotFile,
  type FetchLike,
  type TimestampMode,
} from './fetch-common';
import { isMain, parseFlags, privatePaths } from './private-data';

const API = 'https://www.googleapis.com/youtube/v3';
const ID = /^[A-Za-z0-9_-]{11}$/;

/** Video id from a bare id or any youtube.com / youtu.be URL form. */
export function parseVideoId(input: string): string | null {
  const s = input.trim();
  if (ID.test(s)) return s;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  let id: string | null | undefined;
  if (host === 'youtu.be') id = url.pathname.split('/')[1];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = url.searchParams.get('v') ?? url.pathname.match(/^\/(?:shorts|live|embed|v)\/([^/?#]+)/)?.[1];
  }
  return id && ID.test(id) ? id : null;
}

export interface YtCommentSnippet {
  authorDisplayName?: string;
  textDisplay?: string;
  textOriginal?: string;
  publishedAt?: string;
  parentId?: string;
}
export interface YtComment {
  id: string;
  snippet: YtCommentSnippet;
}
export interface YtThread {
  id: string;
  snippet: { topLevelComment: YtComment; totalReplyCount?: number };
  replies?: { comments?: YtComment[] };
}
export interface YtVideo {
  id: string;
  title: string;
  channelTitle: string;
}

interface Listing<T> {
  items?: T[];
  nextPageToken?: string;
}

/** Build the snapshot: each top-level comment followed by its replies, oldest first (as the page expands them). */
export function youtubeSnapshot(
  video: YtVideo,
  threads: YtThread[],
  replies: Map<string, YtComment[]>,
  mode: TimestampMode,
  now: Date,
): PageSnapshot {
  let n = 0;
  const comments: SnapshotComment[] = [];
  const toComment = (c: YtComment, ids: { commentId: string; parentId?: string; threadId: string }): SnapshotComment | null => {
    const username = c.snippet.authorDisplayName?.trim();
    const content = (c.snippet.textOriginal ?? c.snippet.textDisplay ?? '').trim();
    if (!username || !content) return null;
    const timestamp = formatTimestamp(c.snippet.publishedAt ? new Date(c.snippet.publishedAt) : null, mode, now);
    return { username, content: content.slice(0, MAX_CONTENT_CHARS), ...(timestamp ? { timestamp } : {}), ...ids };
  };
  for (const t of threads) {
    const topId = `c${++n}`;
    const top = toComment(t.snippet.topLevelComment, { commentId: topId, threadId: topId });
    if (!top) continue;
    comments.push(top);
    const own = replies.get(t.id) ?? t.replies?.comments ?? [];
    const seen = new Set<string>();
    const sorted = [...own]
      .filter((r) => !seen.has(r.id) && seen.add(r.id))
      .sort((a, b) => (a.snippet.publishedAt ?? '').localeCompare(b.snippet.publishedAt ?? ''));
    for (const r of sorted) {
      const reply = toComment(r, { commentId: `c${++n}`, parentId: topId, threadId: topId });
      if (reply) comments.push(reply);
    }
  }
  return makeSnapshot({
    platform: 'youtube',
    host: 'www.youtube.com',
    primary: { username: video.channelTitle, content: video.title },
    comments,
    now,
  });
}

/** A YouTube API error body → its first reason ("quotaExceeded", "commentsDisabled" …). */
export function youtubeReason(body: unknown): string {
  const err = (body as { error?: { errors?: Array<{ reason?: string }>; status?: string; message?: string } } | null)?.error;
  return err?.errors?.[0]?.reason ?? err?.status ?? 'unknown';
}

/** Errors that end the whole run (vs. skipping one video). */
const FATAL: Record<string, string> = {
  quotaExceeded: 'YouTube Data API quota exhausted for today (default 10,000 units, reset at midnight Pacific). Videos already written are kept: rerun the rest tomorrow.',
  dailyLimitExceeded: 'YouTube Data API daily limit reached. Videos already written are kept: rerun the rest tomorrow.',
  rateLimitExceeded: 'YouTube Data API rate limit hit: rerun with a larger --delay-ms.',
  keyInvalid: 'YOUTUBE_API_KEY was rejected (invalid key). Check the value in .env.',
  API_KEY_INVALID: 'YOUTUBE_API_KEY was rejected (invalid key). Check the value in .env.',
  accessNotConfigured: 'YouTube Data API v3 is not enabled for this key\'s Google Cloud project: enable it in the API library.',
  SERVICE_DISABLED: 'YouTube Data API v3 is not enabled for this key\'s Google Cloud project: enable it in the API library.',
  ipRefererBlocked: 'This key is restricted (IP / referrer) and refuses requests from here: allow it, or use an unrestricted local key.',
  forbidden: 'YouTube refused the request (forbidden): check the key\'s API restrictions.',
};

export class FatalFetchError extends Error {}

export interface YoutubeFetchOptions {
  key: string;
  fetch: FetchLike;
  delayMs: number;
  maxComments: number;
  order: 'relevance' | 'time';
  fullReplies: boolean;
  timestamps: TimestampMode;
  now?: Date;
  log?: (line: string) => void;
}

/** Quota units spent (one per list call), for the run summary. */
export interface QuotaTally {
  units: number;
}

export async function fetchVideo(videoId: string, opts: YoutubeFetchOptions, quota: QuotaTally = { units: 0 }): Promise<PageSnapshot> {
  const polite = { fetch: opts.fetch, delayMs: opts.delayMs, retries: 4, secrets: [opts.key], log: opts.log };
  const call = async <T>(path: string, params: Record<string, string>): Promise<T> => {
    const qs = new URLSearchParams({ ...params, key: opts.key });
    quota.units += 1;
    try {
      return await getJson<T>(`${API}/${path}?${qs}`, polite);
    } catch (e) {
      if (e instanceof HttpError) {
        const reason = youtubeReason(e.body);
        if (FATAL[reason]) throw new FatalFetchError(FATAL[reason]!);
        // 400 "API key not valid" arrives as reason "badRequest".
        const message = (e.body as { error?: { message?: string } } | null)?.error?.message ?? '';
        if (/api key not valid/i.test(message)) throw new FatalFetchError(FATAL.keyInvalid!);
        throw new Error(`${reason}: ${message || e.message}`);
      }
      throw e;
    }
  };

  const videos = await call<Listing<{ id: string; snippet: { title: string; channelTitle: string } }>>('videos', { part: 'snippet', id: videoId });
  const v = videos.items?.[0];
  if (!v) throw new Error('videoNotFound: no such public video');
  const video: YtVideo = { id: v.id, title: v.snippet.title, channelTitle: v.snippet.channelTitle };

  const threads: YtThread[] = [];
  let pageToken: string | undefined;
  do {
    const page = await call<Listing<YtThread>>('commentThreads', {
      part: 'snippet,replies',
      videoId,
      maxResults: '100',
      textFormat: 'plainText',
      order: opts.order,
      ...(pageToken ? { pageToken } : {}),
    });
    threads.push(...(page.items ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken && threads.length < opts.maxComments);
  threads.splice(opts.maxComments);

  const replies = new Map<string, YtComment[]>();
  if (opts.fullReplies) {
    for (const t of threads) {
      const inline = t.replies?.comments?.length ?? 0;
      if ((t.snippet.totalReplyCount ?? 0) <= inline) continue;
      const all: YtComment[] = [];
      let token: string | undefined;
      do {
        const page = await call<Listing<YtComment>>('comments', {
          part: 'snippet',
          parentId: t.id,
          maxResults: '100',
          textFormat: 'plainText',
          ...(token ? { pageToken: token } : {}),
        });
        all.push(...(page.items ?? []));
        token = page.nextPageToken;
      } while (token);
      replies.set(t.id, all);
    }
  }
  return youtubeSnapshot(video, threads, replies, opts.timestamps, opts.now ?? new Date());
}

async function main(): Promise<void> {
  const known = {
    dir: 'string', file: 'string', 'max-comments': 'number', order: 'string', 'full-replies': 'boolean',
    timestamps: 'string', 'delay-ms': 'number',
  } as const;
  const { flags, positional } = splitArgs(process.argv.slice(2), known);
  const f = parseFlags(flags, known);
  const paths = privatePaths(typeof f.dir === 'string' ? f.dir : undefined);

  const key = envValue('YOUTUBE_API_KEY');
  if (!key) {
    throw new Error(
      'YOUTUBE_API_KEY is not set. Create a YouTube Data API v3 key (Google Cloud console → APIs & Services → Credentials) ' +
        'and put `YOUTUBE_API_KEY=...` in .env at the repo root (git-ignored), or export it in your shell.',
    );
  }
  const listFile = typeof f.file === 'string' ? f.file : paths.youtubeUrls;
  const inputs = positional.length > 0 ? positional : readListFile(listFile);
  if (inputs.length === 0) throw new Error(`no videos: pass IDs / URLs as arguments or list them in ${listFile}`);
  const ids: string[] = [];
  for (const input of inputs) {
    const id = parseVideoId(input);
    if (!id) process.stderr.write(`skip: not a YouTube video id or URL: ${input}\n`);
    else if (!ids.includes(id)) ids.push(id);
  }
  const order = f.order ?? 'relevance';
  if (order !== 'relevance' && order !== 'time') throw new Error('--order must be relevance or time');

  const opts: YoutubeFetchOptions = {
    key,
    fetch: fetch as unknown as FetchLike,
    delayMs: (f['delay-ms'] as number | undefined) ?? 300,
    maxComments: (f['max-comments'] as number | undefined) ?? 500,
    order,
    fullReplies: f['full-replies'] === true,
    timestamps: parseTimestampMode(f.timestamps),
    log: (l) => process.stdout.write(`${l}\n`),
  };
  const quota: QuotaTally = { units: 0 };
  const date = new Date().toISOString().slice(0, 10);
  let written = 0;
  for (const id of ids) {
    try {
      const snap = await fetchVideo(id, opts, quota);
      const file = join(paths.raw, 'youtube', `youtube-${id}-${date}.json`);
      writeSnapshotFile(file, snap);
      written++;
      process.stdout.write(`✓ ${id}  ${snap.comments.length} comments  "${snap.primary?.content ?? ''}" → ${file}\n`);
    } catch (e) {
      if (e instanceof FatalFetchError) {
        process.stderr.write(`\n${e.message}\n`);
        break;
      }
      process.stderr.write(`✗ ${id}  skipped: ${(e as Error).message}\n`);
    }
  }
  process.stdout.write(`\n${written}/${ids.length} video(s) written · ~${quota.units} quota unit(s) used. Next: npm run eval:ingest\n`);
  if (written === 0) process.exitCode = 1;
}

if (isMain(import.meta.url)) {
  main().catch((error: Error) => {
    process.stderr.write(`fetch-youtube failed: ${error.message}\n`);
    process.exit(1);
  });
}
