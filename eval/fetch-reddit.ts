/**
 * `npm run eval:fetch:reddit -- <post id or URL> …` — public Reddit threads
 * from the Arctic Shift archive (no account, no key) into page snapshots.
 *
 *   posts   CLI args (1yc788s, t3_1yc788s, reddit.com/r/…/comments/1yc788s/…,
 *           redd.it/1yc788s), or one per line in eval/datasets/private/reddit-posts.txt
 *
 * Per thread only: /api/posts/ids (author, title, body) and
 * /api/comments/tree?link_id=t3_<id> (nested comments). No subreddit-wide
 * searches. Output: eval/datasets/private/raw/reddit/reddit-<id>-<date>.json.
 *
 * What the browser would see:
 *  - comment markdown rendered to visible text, with `{ text, href }` links
 *    (markdown links, bare URLs, r/ and u/ autolinks; query strings dropped)
 *    and HTML entities unescaped
 *  - `[deleted]` / `[removed]` comments skipped (their replies keep their place)
 *  - "load more" stubs skipped, like the collapsed page
 *  - post author = page author (+ handle), post body = subject text, post
 *    title = eval-only pageTitle
 *
 * Moderation caveat: Arctic Shift often captures a comment seconds after
 * posting, before Reddit's filters or moderators remove it, so it can keep
 * scams no browser user ever saw. Every comment carries `captureLagSec`
 * (capture time − post time); `eval:split` keeps comments captured < 1 h
 * after posting out of the holdout. Removal state, votes, flair and
 * "is submitter" are never read.
 *
 * Options:
 *   --max N            comments per thread (default 500)
 *   --timestamps relative|iso|none   default relative; iso = old Reddit's <time datetime>
 *   --delay-ms N       pause before each request (default 1000)
 *   --file PATH        read posts from another list file
 */
import { join } from 'node:path';
import { snapshotLink, type PageLink, type SnapshotComment } from '../src/core';
import {
  formatTimestamp,
  getJson,
  MAX_CONTENT_CHARS,
  makeSnapshot,
  parseTimestampMode,
  readListFile,
  splitArgs,
  writeSnapshotFile,
  type FetchLike,
  type TimestampMode,
} from './fetch-common';
import { isMain, parseFlags, privatePaths, type EvalPageSnapshot, type EvalSnapshotComment } from './private-data';

const API = 'https://arctic-shift.photon-reddit.com/api';
const POST_ID = /^[a-z0-9]{4,12}$/;

/** Base-36 post id from an id, a t3_ fullname, or a reddit.com / redd.it URL. */
export function parsePostId(input: string): string | null {
  const s = input.trim();
  const bare = s.replace(/^t3_/i, '').toLowerCase();
  if (POST_ID.test(bare) && !s.includes('/')) return bare;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|old|new|np|m)\./, '');
  let id: string | undefined;
  if (host === 'redd.it') id = url.pathname.split('/')[1];
  else if (host === 'reddit.com') id = url.pathname.match(/\/comments\/([a-z0-9]+)/i)?.[1];
  return id && POST_ID.test(id.toLowerCase()) ? id.toLowerCase() : null;
}

// Markdown → visible text + links

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function unescapeHtml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      // Reddit's "&#x200B;" spacer renders as nothing.
      if (code === 0x200b) return '';
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const MAX_LINKS = 10;
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>()[\]]+(?:\([^\s<>()]*\)[^\s<>()[\]]*)*/gi;
const SUB_USER_RE = /(^|[^\w/])\/?((?:r|u|user)\/[A-Za-z0-9_-]{2,30})\b/g;

/**
 * Reddit markdown as the page renders it: the visible text and the links
 * (anchor text + destination). Emphasis / headings / quotes / list markers /
 * spoilers / superscripts lose their markup; code keeps its literal text.
 */
export function renderRedditMarkdown(md: string): { text: string; links: PageLink[] } {
  const tokens: string[] = [];
  const links: PageLink[] = [];
  const hold = (visible: string) => `${tokens.push(visible) - 1}`;
  const addLink = (text: string, href: string) => {
    const clean = snapshotLink({ text, href: /^www\./i.test(href) ? `https://${href}` : href });
    if (clean && links.length < MAX_LINKS) links.push(clean);
  };

  let s = unescapeHtml(md).replace(/\r\n?/g, '\n');
  // Fenced code: literal text, no markdown inside.
  s = s.replace(/^```[^\n]*\n([\s\S]*?)^```[ \t]*$/gm, (_m, code: string) => hold(code.replace(/\n$/, '')));
  // Backslash escapes and inline code.
  s = s.replace(/\\([\\`*_{}[\]()#+\-.!>~^|])/g, (_m, ch: string) => hold(ch));
  s = s.replace(/`([^`\n]+)`/g, (_m, code: string) => hold(code));
  // The API escapes the markdown source once; markdown then decodes its own
  // entities ("&#x200B;" spacers, a typed "&amp;"), except inside code.
  s = unescapeHtml(s);
  // Images / gifs are not text.
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
  // [text](url "title") and <url>.
  s = s.replace(
    /\[([^\]\n]*)\]\(\s*<?((?:https?:\/\/|www\.|\/)[^\s)<>]*(?:\([^\s)]*\)[^\s)<>]*)*)>?(?:\s+"[^"]*")?\s*\)/gi,
    (_m, text: string, href: string) => {
      const visible = text.replace(/(\d+)/g, (_x, i: string) => tokens[Number(i)]!);
      addLink(visible, href.startsWith('/') ? `https://www.reddit.com${href}` : href);
      return hold(visible);
    },
  );
  s = s.replace(/<((?:https?:\/\/)[^\s<>]+)>/gi, (_m, url: string) => {
    addLink(url, url);
    return hold(url);
  });
  // Bare URLs, then r/ and u/ autolinks.
  s = s.replace(URL_RE, (url) => {
    const trimmed = url.replace(/[.,;:!?'"]+$/, '');
    addLink(trimmed, trimmed);
    return hold(trimmed) + url.slice(trimmed.length);
  });
  s = s.replace(SUB_USER_RE, (_m, pre: string, path: string) => {
    addLink(path, `https://www.reddit.com/${path.replace(/^u\//, 'user/')}`);
    return pre + hold(path);
  });

  // Block markup, line by line.
  s = s
    .split('\n')
    .map((line) => {
      if (/^\s*([*_-])(\s*\1){2,}\s*$/.test(line)) return '';
      if (/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line)) return '';
      return line
        .replace(/^(\s*>)+\s?/, '')
        .replace(/^[ \t]+/, '')
        .replace(/^\s{0,3}#{1,6}\s+/, '')
        .replace(/^\s*(?:[*+-]|\d+[.)])\s+/, '')
        .replace(/\s*\|\s*/g, (m, offset: number, whole: string) => (offset === 0 || offset + m.length === whole.length ? '' : ' '));
    })
    .join('\n');

  // Inline emphasis, spoilers, superscript.
  s = s
    .replace(/>!([\s\S]*?)!</g, '$1')
    .replace(/(\*{1,3})(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/(^|[^\p{L}\p{N}])(_{1,3})(?=\S)([\s\S]*?\S)\2(?=[^\p{L}\p{N}]|$)/gu, '$1$3')
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1')
    .replace(/\^\(([^)]*)\)/g, '$1')
    .replace(/\^(?=\S)/g, '');

  const text = s
    .replace(/(\d+)/g, (_m, i: string) => tokens[Number(i)]!)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { text, links };
}

// Arctic Shift → snapshot

export interface ArcticPost {
  id: string;
  author?: string;
  title?: string;
  selftext?: string;
}

export interface ArcticComment {
  id: string;
  author?: string;
  body?: string;
  parent_id?: string;
  created_utc?: number;
  retrieved_on?: number;
  replies?: { data?: { children?: ArcticNode[] } } | '';
}

export interface ArcticNode {
  kind: string;
  data: ArcticComment;
}

const GONE = /^\[(deleted|removed)\]$/i;

export function redditSnapshot(post: ArcticPost, tree: ArcticNode[], mode: TimestampMode, now: Date, max = Infinity): EvalPageSnapshot {
  const comments: EvalSnapshotComment[] = [];
  let n = 0;
  const visit = (node: ArcticNode, parentLocal: string | undefined, threadLocal: string | undefined) => {
    if (node.kind !== 't1' || !node.data || comments.length >= max) return;
    const c = node.data;
    const id = `c${++n}`;
    const thread = threadLocal ?? id;
    const author = (c.author ?? '').trim();
    const body = (c.body ?? '').trim();
    if (author && !GONE.test(author) && body && !GONE.test(body)) {
      const { text, links } = renderRedditMarkdown(body);
      if (text) {
        const timestamp = formatTimestamp(typeof c.created_utc === 'number' ? new Date(c.created_utc * 1000) : null, mode, now);
        const lag =
          typeof c.created_utc === 'number' && typeof c.retrieved_on === 'number' ? Math.max(0, Math.round(c.retrieved_on - c.created_utc)) : undefined;
        comments.push({
          username: author,
          content: text.slice(0, MAX_CONTENT_CHARS),
          ...(timestamp ? { timestamp } : {}),
          ...(links.length ? { links } : {}),
          commentId: id,
          ...(parentLocal ? { parentId: parentLocal } : {}),
          threadId: thread,
          ...(lag !== undefined ? { captureLagSec: lag } : {}),
        });
      }
    }
    const replies = typeof c.replies === 'object' ? (c.replies.data?.children ?? []) : [];
    for (const r of replies) visit(r, id, thread);
  };
  for (const node of tree) visit(node, undefined, undefined);

  const author = (post.author ?? '').trim();
  const liveAuthor = author && !GONE.test(author) ? author : null;
  const body = (post.selftext ?? '').trim();
  const subject: SnapshotComment = {
    username: liveAuthor,
    content: body && !GONE.test(body) ? renderRedditMarkdown(body).text.slice(0, MAX_CONTENT_CHARS) || null : null,
    ...(liveAuthor ? { handle: liveAuthor } : {}),
  };
  const title = (post.title ?? '').trim();
  return makeSnapshot({
    platform: 'reddit',
    host: 'www.reddit.com',
    pageKind: 'post',
    primary: subject,
    comments,
    provenance: { source: 'arctic-shift', surface: 'on-surface', ...(title ? { pageTitle: unescapeHtml(title) } : {}) },
    now,
  });
}

export interface RedditFetchOptions {
  fetch: FetchLike;
  delayMs: number;
  max: number;
  timestamps: TimestampMode;
  now?: Date;
  log?: (line: string) => void;
  backoff?: (attempt: number) => number;
}

/** Arctic Shift answers 422 "Timeout. Maybe slow down a bit" under load: retried like 429. */
export async function fetchThread(postId: string, opts: RedditFetchOptions): Promise<EvalPageSnapshot> {
  const polite = { fetch: opts.fetch, delayMs: opts.delayMs, retries: 5, retryStatuses: [422], log: opts.log, ...(opts.backoff ? { backoff: opts.backoff } : {}) };
  const posts = await getJson<{ data?: ArcticPost[] | null; error?: string }>(`${API}/posts/ids?ids=${postId}`, polite);
  const post = posts.data?.[0];
  if (!post) throw new Error(`post ${postId} not in the archive${posts.error ? ` (${posts.error})` : ''}`);
  const tree = await getJson<{ data?: ArcticNode[] | null; error?: string }>(
    `${API}/comments/tree?link_id=t3_${postId}&limit=${Math.max(1, Math.floor(opts.max))}`,
    polite,
  );
  if (!tree.data) throw new Error(`no comment tree for ${postId}${tree.error ? ` (${tree.error})` : ''}`);
  return redditSnapshot(post, tree.data, opts.timestamps, opts.now ?? new Date(), opts.max);
}

async function main(): Promise<void> {
  const known = { dir: 'string', file: 'string', max: 'number', timestamps: 'string', 'delay-ms': 'number' } as const;
  const { flags, positional } = splitArgs(process.argv.slice(2), known);
  const f = parseFlags(flags, known);
  const paths = privatePaths(typeof f.dir === 'string' ? f.dir : undefined);
  const listFile = typeof f.file === 'string' ? f.file : join(paths.dir, 'reddit-posts.txt');
  const inputs = positional.length > 0 ? positional : readListFile(listFile);
  if (inputs.length === 0) throw new Error(`no posts: pass post IDs / URLs as arguments or list them in ${listFile}`);
  const ids: string[] = [];
  for (const input of inputs) {
    const id = parsePostId(input);
    if (!id) process.stderr.write(`skip: not a Reddit post id or URL: ${input}\n`);
    else if (!ids.includes(id)) ids.push(id);
  }
  const opts: RedditFetchOptions = {
    fetch: fetch as unknown as FetchLike,
    delayMs: (f['delay-ms'] as number | undefined) ?? 1000,
    max: (f.max as number | undefined) ?? 500,
    timestamps: parseTimestampMode(f.timestamps),
    log: (l) => process.stdout.write(`${l}\n`),
  };
  const date = new Date().toISOString().slice(0, 10);
  let written = 0;
  for (const id of ids) {
    try {
      const snap = await fetchThread(id, opts);
      const file = join(paths.raw, 'reddit', `reddit-${id}-${date}.json`);
      writeSnapshotFile(file, snap);
      written++;
      const early = snap.comments.filter((c) => (c.captureLagSec ?? 0) < 3600).length;
      process.stdout.write(`✓ ${id}  ${snap.comments.length} comments (${early} captured < 1 h after posting)  "${snap.eval?.pageTitle ?? ''}" → ${file}\n`);
    } catch (e) {
      process.stderr.write(`✗ ${id}  skipped: ${(e as Error).message}\n`);
    }
  }
  process.stdout.write(`\n${written}/${ids.length} thread(s) written. Next: npm run eval:ingest\n`);
  if (written === 0) process.exitCode = 1;
}

if (isMain(import.meta.url)) {
  main().catch((error: Error) => {
    process.stderr.write(`fetch-reddit failed: ${error.message}\n`);
    process.exit(1);
  });
}
