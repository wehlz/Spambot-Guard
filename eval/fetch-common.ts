/**
 * Shared plumbing for the API fetchers (eval/fetch-youtube.ts, eval/fetch-steam.ts).
 *
 * Fetchers write ordinary page snapshots (the popup's export schema) into
 * eval/datasets/private/raw/<platform>/, so `npm run eval:ingest` treats them
 * exactly like browser exports. Secrets come from process.env or the
 * git-ignored .env at the repo root, and are redacted from every error.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SNAPSHOT_SCHEMA, SNAPSHOT_SCHEMA_VERSION, type PageKind, type SnapshotComment } from '../src/core';
import { packageVersion, ROOT, type EvalPageSnapshot, type EvalProvenance, type EvalSnapshotComment } from './private-data';

// Environment

/** KEY=VALUE lines; `#` comments, `export ` prefixes and matching quotes allowed. */
export function parseDotEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.replace(/^export\s+/, '').match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let value = m[2]!.trim();
    const quoted = value.match(/^(['"])(.*)\1$/);
    value = quoted ? quoted[2]! : value.replace(/\s+#.*$/, '');
    out[m[1]!] = value;
  }
  return out;
}

/** A variable from process.env, else from the repo's git-ignored .env. Empty counts as missing. */
export function envValue(name: string, envFile = join(ROOT, '.env')): string | undefined {
  const fromEnv = process.env[name]?.trim();
  if (fromEnv) return fromEnv;
  if (!existsSync(envFile)) return undefined;
  return parseDotEnv(readFileSync(envFile, 'utf8'))[name]?.trim() || undefined;
}

/** Replace every occurrence of each secret (and its URL-encoded form) with "***". */
export function redact(text: string, ...secrets: Array<string | undefined>): string {
  let out = text;
  for (const s of secrets) {
    if (!s) continue;
    for (const form of new Set([s, encodeURIComponent(s)])) out = out.split(form).join('***');
  }
  return out;
}

// Lists

/** Non-empty lines of a local list file, `#` comments stripped. Missing file → []. */
export function readListFile(file: string): string[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.replace(/#.*$/, '').trim())
    .filter(Boolean);
}

// CLI

/** Split CLI args into `--flags` (with their values) and positional inputs. */
export function splitArgs(argv: string[], known: Record<string, 'string' | 'number' | 'boolean'>): { flags: string[]; positional: string[] } {
  const flags: string[] = [];
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    flags.push(arg);
    if (known[arg.slice(2)] && known[arg.slice(2)] !== 'boolean' && i + 1 < argv.length) flags.push(argv[++i]!);
  }
  return { flags, positional };
}

// HTTP

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export type FetchLike = (url: string, init?: { headers?: Record<string, string> }) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown,
  ) {
    super(message);
  }
}

export interface PoliteOptions {
  fetch: FetchLike;
  /** Pause before every request (polite pacing). */
  delayMs: number;
  /** Retries for 429 / 5xx, with exponential backoff (honours Retry-After). */
  retries: number;
  /** Secrets to redact from error messages. */
  secrets?: Array<string | undefined>;
  log?: (line: string) => void;
  /** Wait before retry `attempt` (default 2 s, 4 s, 8 s … capped at 60 s). */
  backoff?: (attempt: number) => number;
  /** Extra statuses that mean "slow down" (429 and 5xx always retry). */
  retryStatuses?: number[];
}

/** GET JSON politely: paced, retried on 429 / 5xx, errors carry the parsed body and never the key. */
export async function getJson<T>(url: string, opts: PoliteOptions): Promise<T> {
  const shown = redact(url, ...(opts.secrets ?? []));
  const backoff = opts.backoff ?? defaultBackoff;
  for (let attempt = 0; ; attempt++) {
    await sleep(opts.delayMs);
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await opts.fetch(url, { headers: { accept: 'application/json', 'user-agent': `spambot-guard-eval/${packageVersion()}` } });
    } catch (e) {
      if (attempt < opts.retries) {
        opts.log?.(`  network error, retrying (${attempt + 1}/${opts.retries})`);
        await sleep(backoff(attempt));
        continue;
      }
      throw new Error(redact(`GET ${shown} failed: ${(e as Error).message}`, ...(opts.secrets ?? [])));
    }
    const text = await res.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      // keep the text
    }
    if (res.status >= 200 && res.status < 300) return body as T;
    const slowDown = res.status === 429 || res.status >= 500 || (opts.retryStatuses ?? []).includes(res.status);
    if (slowDown && attempt < opts.retries) {
      const retryAfter = Number(res.headers.get('retry-after'));
      const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : backoff(attempt);
      opts.log?.(`  HTTP ${res.status}, waiting ${Math.round(wait / 1000)} s (${attempt + 1}/${opts.retries})`);
      await sleep(wait);
      continue;
    }
    throw new HttpError(redact(`GET ${shown} → HTTP ${res.status}`, ...(opts.secrets ?? [])), res.status, body);
  }
}

/** 2 s, 4 s, 8 s … capped at 60 s. */
const defaultBackoff = (attempt: number) => Math.min(60_000, 2_000 * 2 ** attempt);

// Snapshots

/**
 * How fetched timestamps are written:
 *   relative  "3 hours ago", what the YouTube / Steam DOM shows (default: keeps
 *             coordination timing as coarse as the extension really sees it)
 *   iso       exact API time (finer than the browser ever gets)
 *   none      omitted
 */
export type TimestampMode = 'relative' | 'iso' | 'none';

export function parseTimestampMode(value: unknown): TimestampMode {
  if (value === undefined) return 'relative';
  if (value === 'relative' || value === 'iso' || value === 'none') return value;
  throw new Error(`--timestamps must be relative, iso or none (got ${String(value)})`);
}

const UNITS: Array<[string, number]> = [
  ['year', 365 * 86_400],
  ['month', 30 * 86_400],
  ['week', 7 * 86_400],
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
  ['second', 1],
];

/** "N <unit>(s) ago", floored to the largest unit (as YouTube renders it). */
export function relativeLabel(at: Date, now: Date): string {
  const secs = Math.max(0, Math.floor((now.getTime() - at.getTime()) / 1000));
  for (const [unit, size] of UNITS) {
    const n = Math.floor(secs / size);
    // Weeks only up to 4, like the site: 35 days is "1 month ago".
    if (n >= 1 && !(unit === 'week' && secs >= 30 * 86_400)) return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  }
  return '0 seconds ago';
}

export function formatTimestamp(at: Date | null, mode: TimestampMode, now: Date): string | undefined {
  if (!at || Number.isNaN(at.getTime()) || mode === 'none') return undefined;
  return mode === 'iso' ? at.toISOString() : relativeLabel(at, now);
}

/**
 * A page snapshot in the popup's export schema (accepted by eval:ingest
 * as-is) plus the eval-only provenance block. Fetchers only ever fill the
 * fields the browser extracts: never account age, follower counts, votes,
 * flair or moderation state.
 */
export function makeSnapshot(input: {
  platform: string;
  host: string;
  pageKind: PageKind;
  primary: SnapshotComment | null;
  comments: EvalSnapshotComment[];
  provenance: EvalProvenance;
  now: Date;
}): EvalPageSnapshot {
  return {
    schema: SNAPSHOT_SCHEMA,
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    exportedAt: input.now.toISOString(),
    extensionVersion: `eval-fetch-${packageVersion()}`,
    platform: input.platform,
    host: input.host,
    pageKind: input.pageKind,
    primary: input.primary,
    comments: input.comments,
    eval: input.provenance,
  };
}

export function writeSnapshotFile(file: string, snap: EvalPageSnapshot): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(snap, null, 1)}\n`);
}

/** Snapshot comment text is capped like the popup export. */
export const MAX_CONTENT_CHARS = 5_000;
