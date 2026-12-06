/**
 * `npm run eval:fetch:steam -- <AppID> …` — pull public Steam user reviews
 * into page snapshots (one page per app). No API key needed.
 *
 *   apps   CLI args (AppIDs or store URLs), or one per line in
 *          eval/datasets/private/steam-apps.txt
 *
 * Uses IUserReviewsService/GetAppReviews/v1 (`input_json`, cursor paging) and
 * writes eval/datasets/private/raw/steam/steam-<appid>-<date>.json in the
 * popup's snapshot schema for `npm run eval:ingest`.
 *
 * Reviews carry only a numeric SteamID, no display name. A 17-digit ID would
 * trip the "username ends with digits" heuristic on every review, so each
 * reviewer gets a stable letters-only pseudonym (reviewer_<salted hash as
 * letters>): username-shape signals are NOT exercised on this source.
 *
 * Options:
 *   --max N            reviews per app (default 300)
 *   --filter recent|updated|all   default recent (spam is rarely voted "helpful")
 *   --language L       Steam language code or "all" (default all)
 *   --timestamps relative|iso|none   default relative
 *   --delay-ms N       pause before each request (default 1500)
 *   --file PATH        read AppIDs from another list file
 *
 * Store reviews are OFF-SURFACE: the extension scores Steam community
 * comment threads, never store reviews. Snapshots are tagged
 * source "steam-reviews", surface "off-surface": cheap human training
 * negatives that `eval:split` keeps out of the holdout. Steam discussion /
 * profile scam threads still come from browser snapshots.
 */
import { join } from 'node:path';
import type { SnapshotComment } from '../src/core';
import {
  formatTimestamp,
  getJson,
  makeSnapshot,
  MAX_CONTENT_CHARS,
  parseTimestampMode,
  readListFile,
  splitArgs,
  writeSnapshotFile,
  type FetchLike,
  type TimestampMode,
} from './fetch-common';
import { isMain, loadSalt, parseFlags, privatePaths, saltedHash, type EvalPageSnapshot } from './private-data';

const REVIEWS_API = 'https://api.steampowered.com/IUserReviewsService/GetAppReviews/v1/';
const APP_DETAILS = 'https://store.steampowered.com/api/appdetails';

/** AppID from a bare number or a store / community URL (…/app/440/…). */
export function parseAppId(input: string): number | null {
  const s = input.trim();
  const m = /^\d{1,10}$/.test(s) ? s : s.match(/\/app\/(\d{1,10})(?:[/?#]|$)/)?.[1];
  const n = m ? Number(m) : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Stable letters-only pseudonym for a SteamID (no digits: see the header). */
export function reviewerPseudonym(salt: string, steamid: string): string {
  const hex = saltedHash(salt, 'steam-reviewer', steamid).slice(0, 10);
  return `reviewer_${[...hex].map((ch) => String.fromCharCode(97 + parseInt(ch, 16))).join('')}`;
}

export interface SteamReview {
  recommendationid: string;
  author?: { steamid?: string };
  review?: string;
  timestamp_created?: number;
}

interface ReviewsResponse {
  response?: { reviews?: SteamReview[]; cursor?: string; success?: number };
}

export function steamSnapshot(
  app: { id: number; name: string },
  reviews: SteamReview[],
  salt: string,
  mode: TimestampMode,
  now: Date,
): EvalPageSnapshot {
  const comments: SnapshotComment[] = [];
  let n = 0;
  for (const r of reviews) {
    const content = (r.review ?? '').trim();
    const steamid = r.author?.steamid;
    if (!content || !steamid) continue;
    const id = `c${++n}`;
    const timestamp = formatTimestamp(r.timestamp_created ? new Date(r.timestamp_created * 1000) : null, mode, now);
    comments.push({
      username: reviewerPseudonym(salt, steamid),
      content: content.slice(0, MAX_CONTENT_CHARS),
      ...(timestamp ? { timestamp } : {}),
      commentId: id,
      threadId: id,
    });
  }
  return makeSnapshot({
    platform: 'steam',
    host: 'store.steampowered.com',
    pageKind: 'review',
    // No page subject: the title keys the page, so re-fetches of one app merge in eval:ingest.
    primary: null,
    comments,
    provenance: { source: 'steam-reviews', surface: 'off-surface', pageTitle: `${app.name} — Steam user reviews` },
    now,
  });
}

export interface SteamFetchOptions {
  fetch: FetchLike;
  delayMs: number;
  max: number;
  filter: 'recent' | 'updated' | 'all';
  language: string;
  timestamps: TimestampMode;
  salt: string;
  now?: Date;
  log?: (line: string) => void;
}

/** Cursor-page through an app's reviews until `max`, an empty page, or a repeated cursor. */
export async function fetchReviews(appid: number, opts: SteamFetchOptions): Promise<SteamReview[]> {
  const polite = { fetch: opts.fetch, delayMs: opts.delayMs, retries: 5, log: opts.log };
  const out: SteamReview[] = [];
  const seen = new Set<string>();
  let cursor = '*';
  for (;;) {
    const input = {
      appid,
      cursor,
      num_per_page: Math.min(100, Math.max(1, opts.max - out.length)),
      filter: opts.filter,
      language: opts.language,
      review_type: 'all',
      purchase_type: 'all',
    };
    const res = await getJson<ReviewsResponse>(`${REVIEWS_API}?input_json=${encodeURIComponent(JSON.stringify(input))}`, polite);
    const page = res.response?.reviews ?? [];
    let added = 0;
    for (const r of page) {
      if (!r.recommendationid || seen.has(r.recommendationid)) continue;
      seen.add(r.recommendationid);
      out.push(r);
      added++;
      if (out.length >= opts.max) return out;
    }
    const next = res.response?.cursor;
    if (added === 0 || !next || next === cursor) return out;
    cursor = next;
  }
}

/** Best-effort store name; falls back to "Steam app <id>". */
export async function fetchAppName(appid: number, opts: Pick<SteamFetchOptions, 'fetch' | 'delayMs' | 'log'>): Promise<string> {
  try {
    const res = await getJson<Record<string, { success?: boolean; data?: { name?: string } }>>(
      `${APP_DETAILS}?appids=${appid}&filters=basic`,
      { fetch: opts.fetch, delayMs: opts.delayMs, retries: 2, log: opts.log },
    );
    const name = res[String(appid)]?.data?.name?.trim();
    if (name) return name;
  } catch {
    // fall through
  }
  return `Steam app ${appid}`;
}

async function main(): Promise<void> {
  const known = {
    dir: 'string', file: 'string', max: 'number', filter: 'string', language: 'string', timestamps: 'string', 'delay-ms': 'number',
  } as const;
  const { flags, positional } = splitArgs(process.argv.slice(2), known);
  const f = parseFlags(flags, known);
  const paths = privatePaths(typeof f.dir === 'string' ? f.dir : undefined);
  const listFile = typeof f.file === 'string' ? f.file : paths.steamApps;
  const inputs = positional.length > 0 ? positional : readListFile(listFile);
  if (inputs.length === 0) throw new Error(`no apps: pass AppIDs / store URLs as arguments or list them in ${listFile}`);
  const ids: number[] = [];
  for (const input of inputs) {
    const id = parseAppId(input);
    if (id === null) process.stderr.write(`skip: not a Steam AppID or app URL: ${input}\n`);
    else if (!ids.includes(id)) ids.push(id);
  }
  const filter = f.filter ?? 'recent';
  if (filter !== 'recent' && filter !== 'updated' && filter !== 'all') throw new Error('--filter must be recent, updated or all');

  const opts: SteamFetchOptions = {
    fetch: fetch as unknown as FetchLike,
    delayMs: (f['delay-ms'] as number | undefined) ?? 1500,
    max: (f.max as number | undefined) ?? 300,
    filter,
    language: typeof f.language === 'string' ? f.language : 'all',
    timestamps: parseTimestampMode(f.timestamps),
    salt: loadSalt(paths),
    log: (l) => process.stdout.write(`${l}\n`),
  };
  const date = new Date().toISOString().slice(0, 10);
  let written = 0;
  for (const id of ids) {
    try {
      const name = await fetchAppName(id, opts);
      const reviews = await fetchReviews(id, opts);
      if (reviews.length === 0) {
        process.stderr.write(`✗ ${id}  no public reviews returned (wrong AppID, or none in this language)\n`);
        continue;
      }
      const snap = steamSnapshot({ id, name }, reviews, opts.salt, opts.timestamps, new Date());
      const file = join(paths.raw, 'steam', `steam-${id}-${date}.json`);
      writeSnapshotFile(file, snap);
      written++;
      process.stdout.write(`✓ ${id}  ${snap.comments.length} reviews  "${name}" → ${file}\n`);
    } catch (e) {
      process.stderr.write(`✗ ${id}  skipped: ${(e as Error).message}\n`);
    }
  }
  process.stdout.write(`\n${written}/${ids.length} app(s) written. Next: npm run eval:ingest\n`);
  if (written === 0) process.exitCode = 1;
}

if (isMain(import.meta.url)) {
  main().catch((error: Error) => {
    process.stderr.write(`fetch-steam failed: ${error.message}\n`);
    process.exit(1);
  });
}
