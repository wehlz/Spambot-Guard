/**
 * `npm run eval:fetch:youtube -- <video id / URL / .info.json> …` — public
 * YouTube comments into page snapshots, with no account by default.
 *
 *   --via yt-dlp (default)  runs a local yt-dlp (not a package dependency):
 *       yt-dlp --skip-download --write-comments --write-info-json \
 *              --extractor-args "youtube:max_comments=150,100,50,10;comment_sort=top" <url>
 *     or converts existing *.info.json files passed as arguments.
 *   --via api               YouTube Data API v3; needs YOUTUBE_API_KEY (env or git-ignored .env)
 *
 *   videos   CLI args, or one per line in eval/datasets/private/youtube-urls.txt
 *
 * Both paths produce what the watch page shows the extension: commenters as
 * "@handle", the channel's display name as page author (plus its bare
 * handle, for creator impersonation), page subject text null (the live DOM
 * reads none), the comment text as displayed, replies under their thread.
 * The video title goes to the eval-only `pageTitle` (labeler context and
 * re-fetch merging, never scored). Output:
 * eval/datasets/private/raw/youtube/youtube-<id>-<date>.json.
 *
 * Options:
 *   --via yt-dlp|api
 *   --yt-dlp PATH            yt-dlp binary (default: $YT_DLP or `yt-dlp` on PATH)
 *   --extractor-args S       override the yt-dlp extractor args above
 *   --timestamps relative|iso|none   default relative: yt-dlp's own "_time_text"
 *                            ("3 hours ago (edited)"), exactly as the page shows
 *   --max-comments N         API: top-level comments per video (default 500)
 *   --order relevance|time   API: relevance (default) matches "Top comments"
 *   --full-replies           API: every reply, not just the ≤5 inlined (more quota)
 *   --delay-ms N             API: pause before each request (default 300)
 *   --file PATH              read videos from another list file
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PageKind, SnapshotComment } from '../src/core';
import {
  envValue,
  formatTimestamp,
  getJson,
  HttpError,
  makeSnapshot,
  MAX_CONTENT_CHARS,
  parseTimestampMode,
  readListFile,
  relativeLabel,
  splitArgs,
  writeSnapshotFile,
  type FetchLike,
  type TimestampMode,
} from './fetch-common';
import { isMain, parseFlags, privatePaths, type EvalPageSnapshot } from './private-data';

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

/** "short" for /shorts/ links, else "watch" (what the extension's page kind would say). */
export const pageKindForInput = (input: string | undefined): PageKind => (/\/shorts\//.test(input ?? '') ? 'short' : 'watch');

/** Bare handle from "@mkbhd" or a channel URL ending in /@mkbhd; undefined for legacy ids. */
export function bareHandle(...candidates: Array<string | undefined | null>): string | undefined {
  for (const c of candidates) {
    const m = (c ?? '').match(/(?:^|\/)@([\p{L}\p{N}_.-]{1,64})\/?$/u);
    if (m) return m[1];
  }
  return undefined;
}

// yt-dlp

export const YTDLP_EXTRACTOR_ARGS = 'youtube:max_comments=150,100,50,10;comment_sort=top';

export interface YtDlpComment {
  id: string;
  /** "root" for top-level comments, else the parent comment id. */
  parent?: string;
  text?: string;
  author?: string;
  /** Unix seconds, approximated by yt-dlp from the relative label. */
  timestamp?: number;
  /** The relative label exactly as the page shows it. */
  _time_text?: string;
}

export interface YtDlpInfo {
  id: string;
  title?: string;
  channel?: string;
  uploader?: string;
  uploader_id?: string;
  uploader_url?: string;
  channel_url?: string;
  webpage_url?: string;
  original_url?: string;
  comments?: YtDlpComment[];
}

/**
 * yt-dlp info → snapshot. Only the fields the browser sees are read: never
 * like counts, "is uploader" / pinned / hearted / verified badges, or ids.
 */
export function ytdlpSnapshot(info: YtDlpInfo, mode: TimestampMode, now: Date, pageKind?: PageKind): EvalPageSnapshot {
  const all = (info.comments ?? []).filter((c) => c && typeof c.id === 'string');
  const known = new Set(all.map((c) => c.id));
  const children = new Map<string, YtDlpComment[]>();
  for (const c of all) {
    const parent = c.parent && c.parent !== 'root' && known.has(c.parent) ? c.parent : 'root';
    children.set(parent, [...(children.get(parent) ?? []), c]);
  }
  const comments: SnapshotComment[] = [];
  const localId = new Map<string, string>();
  let n = 0;
  const visit = (c: YtDlpComment, parentLocal: string | undefined, threadLocal: string | undefined) => {
    const username = c.author?.trim();
    const content = (c.text ?? '').trim();
    const id = `c${++n}`;
    localId.set(c.id, id);
    const thread = threadLocal ?? id;
    if (username && content) {
      const timestamp = ytdlpTimestamp(c, mode, now);
      comments.push({
        username,
        content: content.slice(0, MAX_CONTENT_CHARS),
        ...(timestamp ? { timestamp } : {}),
        commentId: id,
        ...(parentLocal ? { parentId: parentLocal } : {}),
        threadId: thread,
      });
    }
    for (const r of children.get(c.id) ?? []) visit(r, id, thread);
  };
  for (const top of children.get('root') ?? []) visit(top, undefined, undefined);

  const title = info.title?.trim();
  const handle = bareHandle(info.uploader_id, info.uploader_url, info.channel_url);
  return makeSnapshot({
    platform: 'youtube',
    host: 'www.youtube.com',
    pageKind: pageKind ?? pageKindForInput(info.original_url ?? info.webpage_url),
    primary: { username: (info.channel ?? info.uploader ?? '').trim() || null, content: null, ...(handle ? { handle } : {}) },
    comments,
    provenance: { source: 'yt-dlp', surface: 'on-surface', ...(title ? { pageTitle: title } : {}) },
    now,
  });
}

function ytdlpTimestamp(c: YtDlpComment, mode: TimestampMode, now: Date): string | undefined {
  if (mode === 'none') return undefined;
  const at = typeof c.timestamp === 'number' ? new Date(c.timestamp * 1000) : null;
  if (mode === 'iso') return formatTimestamp(at, 'iso', now);
  const shown = c._time_text?.trim();
  if (shown) return shown;
  return at ? relativeLabel(at, now) : undefined;
}

export function ytdlpArgs(videoId: string, outDir: string, extractorArgs = YTDLP_EXTRACTOR_ARGS): string[] {
  return [
    '--skip-download',
    '--write-comments',
    '--write-info-json',
    '--no-write-playlist-metafiles',
    '--ignore-no-formats-error',
    '--extractor-args',
    extractorArgs,
    '-P',
    outDir,
    '-o',
    '%(id)s.%(ext)s',
    `https://www.youtube.com/watch?v=${videoId}`,
  ];
}

export type Spawner = (bin: string, args: string[]) => Promise<{ code: number | null; error?: NodeJS.ErrnoException }>;

const defaultSpawner: Spawner = (bin, args) =>
  new Promise((resolve) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'inherit', 'inherit'] });
    child.on('error', (error: NodeJS.ErrnoException) => resolve({ code: null, error }));
    child.on('close', (code) => resolve({ code }));
  });

/** Run yt-dlp for one video; returns the info.json path. */
export async function runYtDlp(
  videoId: string,
  opts: { bin: string; outDir: string; extractorArgs?: string; spawner?: Spawner },
): Promise<string> {
  mkdirSync(opts.outDir, { recursive: true });
  const { code, error } = await (opts.spawner ?? defaultSpawner)(opts.bin, ytdlpArgs(videoId, opts.outDir, opts.extractorArgs));
  if (error?.code === 'ENOENT') {
    throw new FatalFetchError(
      `yt-dlp not found (${opts.bin}). Install it (\`pip install -U yt-dlp\` or \`winget install yt-dlp\`), ` +
        'pass --yt-dlp PATH, or use --via api.',
    );
  }
  if (error) throw new Error(`yt-dlp failed to start: ${error.message}`);
  const file = join(opts.outDir, `${videoId}.info.json`);
  if (code !== 0 || !existsSync(file)) throw new Error(`yt-dlp exited with code ${code} and wrote no ${videoId}.info.json`);
  return file;
}

export function readInfoJson(file: string): YtDlpInfo {
  const info = JSON.parse(readFileSync(file, 'utf8')) as YtDlpInfo;
  if (!info || typeof info.id !== 'string') throw new Error(`${file} is not a yt-dlp info.json`);
  if (!Array.isArray(info.comments)) throw new Error(`${file} has no comments: run yt-dlp with --write-comments`);
  return info;
}

// YouTube Data API v3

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
  /** Bare channel handle ("mkbhd"), from channels.list customUrl. */
  handle?: string;
}

interface Listing<T> {
  items?: T[];
  nextPageToken?: string;
}

/** API → snapshot: each top-level comment followed by its replies, oldest first (as the page expands them). */
export function youtubeSnapshot(
  video: YtVideo,
  threads: YtThread[],
  replies: Map<string, YtComment[]>,
  mode: TimestampMode,
  now: Date,
  pageKind: PageKind = 'watch',
): EvalPageSnapshot {
  let n = 0;
  const comments: SnapshotComment[] = [];
  const toComment = (c: YtComment, ids: { commentId: string; parentId?: string; threadId: string }): SnapshotComment | null => {
    const username = c.snippet.authorDisplayName?.trim();
    // textDisplay is the text as shown; textOriginal is the raw edit source.
    const content = (c.snippet.textDisplay ?? c.snippet.textOriginal ?? '').trim();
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
    pageKind,
    // The live watch page reads only the channel name as the subject: no text.
    primary: { username: video.channelTitle, content: null, ...(video.handle ? { handle: video.handle } : {}) },
    comments,
    provenance: { source: 'youtube-api', surface: 'on-surface', pageTitle: video.title },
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
  pageKind?: PageKind;
  now?: Date;
  log?: (line: string) => void;
}

/** Quota units spent (one per list call), for the run summary. */
export interface QuotaTally {
  units: number;
}

export async function fetchVideo(videoId: string, opts: YoutubeFetchOptions, quota: QuotaTally = { units: 0 }): Promise<EvalPageSnapshot> {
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

  const videos = await call<Listing<{ id: string; snippet: { title: string; channelTitle: string; channelId?: string } }>>('videos', {
    part: 'snippet',
    id: videoId,
  });
  const v = videos.items?.[0];
  if (!v) throw new Error('videoNotFound: no such public video');
  const video: YtVideo = { id: v.id, title: v.snippet.title, channelTitle: v.snippet.channelTitle };
  if (v.snippet.channelId) {
    const channels = await call<Listing<{ snippet?: { customUrl?: string } }>>('channels', { part: 'snippet', id: v.snippet.channelId });
    const handle = bareHandle(channels.items?.[0]?.snippet?.customUrl);
    if (handle) video.handle = handle;
  }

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
  return youtubeSnapshot(video, threads, replies, opts.timestamps, opts.now ?? new Date(), opts.pageKind);
}

// CLI

async function main(): Promise<void> {
  const known = {
    dir: 'string', file: 'string', via: 'string', 'yt-dlp': 'string', 'extractor-args': 'string', 'max-comments': 'number',
    order: 'string', 'full-replies': 'boolean', timestamps: 'string', 'delay-ms': 'number',
  } as const;
  const { flags, positional } = splitArgs(process.argv.slice(2), known);
  const f = parseFlags(flags, known);
  const paths = privatePaths(typeof f.dir === 'string' ? f.dir : undefined);
  const via = f.via ?? 'yt-dlp';
  if (via !== 'yt-dlp' && via !== 'api') throw new Error('--via must be yt-dlp or api');
  const timestamps = parseTimestampMode(f.timestamps);
  const date = new Date().toISOString().slice(0, 10);
  const save = (snap: EvalPageSnapshot, id: string) => {
    const file = join(paths.raw, 'youtube', `youtube-${id}-${date}.json`);
    writeSnapshotFile(file, snap);
    process.stdout.write(`✓ ${id}  ${snap.comments.length} comments  "${snap.eval?.pageTitle ?? ''}" → ${file}\n`);
  };

  const listFile = typeof f.file === 'string' ? f.file : paths.youtubeUrls;
  const inputs = positional.length > 0 ? positional : readListFile(listFile);
  if (inputs.length === 0) throw new Error(`no videos: pass IDs / URLs / .info.json files as arguments or list them in ${listFile}`);

  // Existing yt-dlp output: convert, no network.
  const infoFiles = inputs.filter((i) => i.endsWith('.info.json'));
  let written = 0;
  for (const file of infoFiles) {
    try {
      const info = readInfoJson(file);
      save(ytdlpSnapshot(info, timestamps, new Date()), info.id);
      written++;
    } catch (e) {
      process.stderr.write(`✗ ${file}  skipped: ${(e as Error).message}\n`);
    }
  }

  const videos: Array<{ id: string; kind: PageKind }> = [];
  for (const input of inputs.filter((i) => !i.endsWith('.info.json'))) {
    const id = parseVideoId(input);
    if (!id) process.stderr.write(`skip: not a YouTube video id or URL: ${input}\n`);
    else if (!videos.some((v) => v.id === id)) videos.push({ id, kind: pageKindForInput(input) });
  }

  if (via === 'yt-dlp') {
    const bin = typeof f['yt-dlp'] === 'string' ? f['yt-dlp'] : (process.env.YT_DLP?.trim() || 'yt-dlp');
    const outDir = join(paths.dir, 'ytdlp-cache');
    for (const v of videos) {
      try {
        const file = await runYtDlp(v.id, { bin, outDir, ...(typeof f['extractor-args'] === 'string' ? { extractorArgs: f['extractor-args'] } : {}) });
        save(ytdlpSnapshot(readInfoJson(file), timestamps, new Date(), v.kind), v.id);
        written++;
      } catch (e) {
        if (e instanceof FatalFetchError) {
          process.stderr.write(`\n${e.message}\n`);
          break;
        }
        process.stderr.write(`✗ ${v.id}  skipped: ${(e as Error).message}\n`);
      }
    }
  } else if (videos.length > 0) {
    const key = envValue('YOUTUBE_API_KEY');
    if (!key) {
      throw new Error(
        'YOUTUBE_API_KEY is not set (needed only for --via api). Put `YOUTUBE_API_KEY=...` in .env at the repo root (git-ignored) or export it.',
      );
    }
    const order = f.order ?? 'relevance';
    if (order !== 'relevance' && order !== 'time') throw new Error('--order must be relevance or time');
    const quota: QuotaTally = { units: 0 };
    for (const v of videos) {
      try {
        const snap = await fetchVideo(
          v.id,
          {
            key,
            fetch: fetch as unknown as FetchLike,
            delayMs: (f['delay-ms'] as number | undefined) ?? 300,
            maxComments: (f['max-comments'] as number | undefined) ?? 500,
            order,
            fullReplies: f['full-replies'] === true,
            timestamps,
            pageKind: v.kind,
            log: (l) => process.stdout.write(`${l}\n`),
          },
          quota,
        );
        save(snap, v.id);
        written++;
      } catch (e) {
        if (e instanceof FatalFetchError) {
          process.stderr.write(`\n${e.message}\n`);
          break;
        }
        process.stderr.write(`✗ ${v.id}  skipped: ${(e as Error).message}\n`);
      }
    }
    process.stdout.write(`~${quota.units} quota unit(s) used.\n`);
  }
  process.stdout.write(`\n${written}/${infoFiles.length + videos.length} video(s) written. Next: npm run eval:ingest\n`);
  if (written === 0) process.exitCode = 1;
}

if (isMain(import.meta.url)) {
  main().catch((error: Error) => {
    process.stderr.write(`fetch-youtube failed: ${error.message}\n`);
    process.exit(1);
  });
}
