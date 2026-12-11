/**
 * Shared plumbing for the real-data toolkit (ingest → sample → label → split).
 *
 * Everything this module reads or writes lives under eval/datasets/private/
 * (git-ignored; tests/private-data-guard.test.ts fails if that ever changes):
 *
 *   raw/*.json              popup "Download page snapshot" files, as exported
 *   .salt                   local random salt for hashing handles (never share)
 *   pool.jsonl              every unique comment, hashed handle, current score
 *   queue.jsonl             what to label next (random + active strata)
 *   labeled-2026.jsonl      your labels, one line per decision (append-only)
 *   gold-reserve.json       random-stratum comments reserved for blind gold labeling
 *   prelabel-batches/       LLM pre-labeling batches out (prompt + input) and back (output)
 *   prelabels.jsonl         imported LLM pre-labels and how each was routed
 *   audit-queue.jsonl       pre-labels a human must review (disagreement / low confidence)
 *   youtube-urls.txt        optional video list for eval:fetch:youtube
 *   steam-apps.txt          optional AppID list for eval:fetch:steam
 *   splits/                 train / val / frozen holdout, grouped by thread
 *   results/                eval runs on private splits
 *
 * Real usernames exist only in raw/ and in memory: derived files carry a
 * salted hash plus handle-shape traits (default handle, trailing digits…).
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isPageSnapshot,
  snapshotLink,
  type PageLink,
  type PageSnapshot,
  type SnapshotComment,
} from '../src/core';
import type { SuspicionLevel } from '../src/core/scorer';
import {
  evalAuthorIdentity,
  evalCanonicalText,
  evalCanonicalUsername,
  evalIsPlatformDefaultHandle,
} from './canonical-v1';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_PRIVATE_DIR = join(ROOT, 'eval', 'datasets', 'private');

/** Files and folders the toolkit owns inside private/ (kept out of the default `npm run eval`). */
export const TOOLKIT_ENTRIES = [
  'raw',
  'splits',
  'results',
  'pool.jsonl',
  'queue.jsonl',
  'labeled-2026.jsonl',
  'prelabel-batches',
  'prelabels.jsonl',
  'audit-queue.jsonl',
] as const;

export interface PrivatePaths {
  dir: string;
  raw: string;
  salt: string;
  pool: string;
  queue: string;
  labeled: string;
  splits: string;
  results: string;
  goldReserve: string;
  prelabelBatches: string;
  prelabels: string;
  auditQueue: string;
  youtubeUrls: string;
  steamApps: string;
}

export function privatePaths(dirArg = DEFAULT_PRIVATE_DIR): PrivatePaths {
  const dir = resolve(dirArg);
  return {
    dir,
    raw: join(dir, 'raw'),
    salt: join(dir, '.salt'),
    pool: join(dir, 'pool.jsonl'),
    queue: join(dir, 'queue.jsonl'),
    labeled: join(dir, 'labeled-2026.jsonl'),
    splits: join(dir, 'splits'),
    results: join(dir, 'results'),
    goldReserve: join(dir, 'gold-reserve.json'),
    prelabelBatches: join(dir, 'prelabel-batches'),
    prelabels: join(dir, 'prelabels.jsonl'),
    auditQueue: join(dir, 'audit-queue.jsonl'),
    youtubeUrls: join(dir, 'youtube-urls.txt'),
    steamApps: join(dir, 'steam-apps.txt'),
  };
}

export const PLATFORMS = ['youtube', 'twitter', 'reddit', 'tiktok', 'steam'] as const;
export const PLATFORM_NAMES: Record<string, string> = {
  youtube: 'YouTube',
  twitter: 'X',
  reddit: 'Reddit',
  tiktok: 'TikTok',
  steam: 'Steam',
};

// Hashing

/** Load the local salt, creating it on first use (32 random bytes, hex). */
export function loadSalt(paths: PrivatePaths, create = true): string {
  if (existsSync(paths.salt)) return readFileSync(paths.salt, 'utf8').trim();
  if (!create) throw new Error(`${paths.salt} is missing: run \`npm run eval:ingest\` first`);
  mkdirSync(paths.dir, { recursive: true });
  const salt = randomBytes(32).toString('hex');
  writeFileSync(paths.salt, `${salt}\n`, { mode: 0o600 });
  return salt;
}

/** Salted SHA-256, 16 hex chars: stable for one salt, meaningless without it. */
export function saltedHash(salt: string, ...parts: string[]): string {
  return createHash('sha256').update(salt).update('\0').update(parts.join('\0')).digest('hex').slice(0, 16);
}

export const authorHashOf = (salt: string, username: string | null | undefined): string =>
  saltedHash(salt, 'author', evalAuthorIdentity(username));

/** Comment text as compared for deduplication: normalized, whitespace-free. */
export const dedupText = (text: string): string => evalCanonicalText(text).replace(/\s+/g, '');

// Handle traits (what the labeler and analysis see instead of the handle)

export interface HandleTraits {
  /** The platform-assigned default format (TikTok user123…, YouTube @user-…, Reddit Word_Word_1234). */
  defaultHandle: boolean;
  /** Count of trailing digits ("mike1987" → 4). */
  trailingDigits: number;
  /** user / guest / account / player + digits only. */
  generic: boolean;
  /** letters + "_" + 6+ hex chars with a digit (user_4f9a3b). */
  randomHex: boolean;
  length: number;
  script: 'latin' | 'non-latin' | 'mixed' | 'none';
  hasUnderscore: boolean;
}

export function handleTraits(username: string | null | undefined, platform: string): HandleTraits {
  const raw = (username ?? '').trim();
  const bare = raw.replace(/^(u\/|@)/i, '');
  const latin = /[a-z]/i.test(bare);
  const other = /[^\p{Script=Latin}\p{N}\p{P}\p{S}\s]/u.test(bare);
  return {
    defaultHandle: evalIsPlatformDefaultHandle(raw, platform),
    trailingDigits: bare.match(/\d+$/)?.[0].length ?? 0,
    generic: /^(user|guest|account|player)\d+$/i.test(bare),
    randomHex: /[a-z]+_(?=[a-f0-9]*\d)[a-f0-9]{6,}(?![a-z0-9])/i.test(bare),
    length: bare.length,
    script: latin && other ? 'mixed' : latin ? 'latin' : other ? 'non-latin' : 'none',
    hasUnderscore: bare.includes('_'),
  };
}

// Records

export type Stratum = 'random' | 'active';
export type HumanLabel = 'human' | 'bot' | 'uncertain';

export interface PoolRecord {
  /** Salted hash of (platform, threadId, authorHash, text): unique in the pool. */
  id: string;
  /** Salted hash of (platform, authorHash, text): survives thread re-grouping. */
  ckey: string;
  platform: string;
  /** Page / thread group: comments sharing it never cross train / val / holdout. */
  threadId: string;
  authorHash: string;
  handle: HandleTraits;
  text: string;
  isReply: boolean;
  /** The comment this one replies to (truncated), for labeling context. */
  parentText?: string;
  /** The page subject's text (post body / tweet), truncated, when the page has one. */
  threadTitle?: string;
  timestamp?: string;
  /** Engine result for this account on its page, at ingest time. */
  score: number;
  level: SuspicionLevel;
  flags: string[];
  /** Why this comment is interesting for active sampling (borderline, flagged…). */
  stratumHint: string[];
  engineVersion: string;
  /**
   * Eval-only provenance (never scored, never shown to the LLM; pageTitle is
   * labeler context). Missing on records ingested before it existed: those
   * are all popup snapshots ("extension", on-surface).
   */
  source?: string;
  surface?: Surface;
  pageKind?: string;
  pageTitle?: string;
  /** Seconds between posting and capture (Arctic Shift): small = may predate moderation. */
  captureLagSec?: number;
}

export interface QueueRecord extends PoolRecord {
  stratum: Stratum;
}

/**
 * Who decided a label:
 *   human        `npm run eval:label` (engine hidden unless peeked); also every
 *                record written before labelSource existed
 *   human_gold   `eval:label --gold`: strictly blind (no engine, no LLM)
 *   human_audit  `eval:label --audit`: a human reviewed an LLM / engine case
 *   llm_agreed   bulk-accepted: high-confidence LLM label that agrees with
 *                the engine. Never reviewed by a person: train / val only.
 */
export type LabelSource = 'human' | 'human_gold' | 'human_audit' | 'llm_agreed';

export const HUMAN_LABEL_SOURCES: readonly LabelSource[] = ['human', 'human_gold', 'human_audit'];

/** True when a person made this decision (a missing labelSource predates the field: human). */
export const isHumanVerified = (r: { labelSource?: LabelSource }): boolean =>
  HUMAN_LABEL_SOURCES.includes(r.labelSource ?? 'human');

export type LlmLabel = 'human' | 'scam_bot' | 'uncertain';
export type LlmConfidence = 'high' | 'medium' | 'low';

/** One LLM pre-label as returned (validated) plus provenance. */
export interface Prelabel {
  ckey: string;
  label: LlmLabel;
  confidence: LlmConfidence;
  reason: string;
  model?: string;
  batch?: string;
  importedAt: string;
}

export interface LabeledRecord extends QueueRecord {
  label: HumanLabel;
  labeledAt: string;
  labelSource?: LabelSource;
  /** The LLM pre-label this decision was made with (llm_agreed / human_audit). */
  prelabel?: Prelabel;
}

export interface SplitRecord extends LabeledRecord {
  split: 'train' | 'val' | 'holdout';
}

// JSONL

export function readJsonl<T>(file: string): T[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim() && !l.trimStart().startsWith('//'))
    .map((l, i) => {
      try {
        return JSON.parse(l) as T;
      } catch (e) {
        throw new Error(`${file}:${i + 1}: invalid JSON (${(e as Error).message})`);
      }
    });
}

export function writeJsonl(file: string, records: unknown[]): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, records.length ? `${records.map((r) => JSON.stringify(r)).join('\n')}\n` : '');
}

/** Labels in file order, the last decision per id winning (relabeling = labeling again). */
export function latestLabels(file: string): Map<string, LabeledRecord> {
  const out = new Map<string, LabeledRecord>();
  for (const r of readJsonl<LabeledRecord>(file)) {
    out.delete(r.id);
    out.set(r.id, r);
  }
  return out;
}

/**
 * Latest label per comment (ckey), file order, with one override: a human
 * decision is never replaced by a later `llm_agreed` line.
 */
export function labelsByCkey(file: string): Map<string, LabeledRecord> {
  const out = new Map<string, LabeledRecord>();
  for (const r of readJsonl<LabeledRecord>(file)) {
    const prev = out.get(r.ckey);
    if (prev && isHumanVerified(prev) && !isHumanVerified(r)) continue;
    out.delete(r.ckey);
    out.set(r.ckey, r);
  }
  return out;
}

/** Handle traits in words, as the labeler (human or LLM) sees them instead of the handle. */
export function describeHandle(h: HandleTraits): string {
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

// Provenance (eval-only)

/**
 * on-surface: a page the extension scans (YouTube watch / Shorts comments,
 * Reddit threads …). off-surface: text the extension never scores in the
 * browser (Steam store reviews): training negatives only, never holdout.
 */
export type Surface = 'on-surface' | 'off-surface';

/** Who collected a snapshot. Popup exports carry no `eval` block: "extension". */
export interface EvalProvenance {
  source: string;
  surface: Surface;
  /** Page title (video / post title): labeler context and re-fetch merging only. */
  pageTitle?: string;
}

/** A fetched snapshot: the popup schema plus an eval-only provenance block. */
export interface EvalSnapshotComment extends SnapshotComment {
  captureLagSec?: number;
}
export interface EvalPageSnapshot extends Omit<PageSnapshot, 'comments'> {
  comments: EvalSnapshotComment[];
  eval?: EvalProvenance;
}

export const EXTENSION_SOURCE = 'extension';

export function provenanceOf(snap: unknown): EvalProvenance {
  const e = (snap as { eval?: Partial<EvalProvenance> } | null)?.eval;
  const source = typeof e?.source === 'string' && /^[a-z0-9-]{1,40}$/.test(e.source) ? e.source : EXTENSION_SOURCE;
  const title = typeof e?.pageTitle === 'string' ? e.pageTitle.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  return { source, surface: e?.surface === 'off-surface' ? 'off-surface' : 'on-surface', ...(title ? { pageTitle: title } : {}) };
}

/** Links re-sanitized on read (query / fragment stripped), whatever wrote the file. */
function cleanLinks(value: unknown): PageLink[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value
    .filter((l): l is PageLink => typeof l?.text === 'string' && typeof l?.href === 'string')
    .slice(0, 10)
    .map(snapshotLink)
    .filter((l): l is PageLink => l !== null);
  return out.length ? out : undefined;
}

// Raw snapshots → pages

/**
 * One comment as the toolkit reads it: an explicit allowlist, so nothing an
 * API or a hand-edited file adds (account age, votes, flair, removal state…)
 * can reach scoring or labeling.
 */
export interface RawComment {
  username: string | null;
  content: string | null;
  timestamp?: string;
  links?: PageLink[];
  commentId?: string;
  parentId?: string;
  threadId?: string;
  /** Fingerprint for dedup / page matching: hash of (author, text). */
  fp: string;
  source: string;
  surface: Surface;
  captureLagSec?: number;
}

export interface RawPage {
  platform: string;
  threadId: string;
  /**
   * `t_<key>` of every merged export. A label's threadId is always one of
   * these, and adding snapshots only adds aliases, so it survives merges.
   */
  threadAliases: string[];
  primary: SnapshotComment | null;
  comments: RawComment[];
  files: string[];
  pageTitle?: string;
  pageKind?: string;
}

function listSnapshots(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listSnapshots(full));
    else if (name.toLowerCase().endsWith('.json')) out.push(full);
  }
  return out;
}

export interface LoadedSnapshots {
  pages: RawPage[];
  skipped: string[];
}

/** Two exports of one page share this many identical (author, text) comments. */
const SAME_PAGE_SHARED = 3;
/** Short reactions ("lol", "first") are not page evidence. */
const FINGERPRINT_MIN_CHARS = 20;

/**
 * Read every snapshot under raw/ and group exports of the same page:
 *  - same platform and same page-subject text (post body, tweet), or
 *  - ≥3 identical (author, text) comments of 20+ chars in common (or every
 *    comment of a smaller export), which is how re-exports and re-sorted
 *    views of one thread look. Over-merging only coarsens split groups;
 *    it can never leak a thread across splits.
 */
export function loadRawPages(paths: PrivatePaths, salt: string): LoadedSnapshots {
  const skipped: string[] = [];
  const snaps: Array<{ file: string; snap: EvalPageSnapshot; prov: EvalProvenance; key: string; fps: Set<string> }> = [];
  for (const file of listSnapshots(paths.raw)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      skipped.push(`${relative(paths.dir, file)} (not JSON)`);
      continue;
    }
    if (!isPageSnapshot(parsed)) {
      skipped.push(`${relative(paths.dir, file)} (not a Spambot Guard page snapshot)`);
      continue;
    }
    const snap = parsed as EvalPageSnapshot;
    const prov = provenanceOf(snap);
    // Pages without subject text (YouTube) merge by their fetched title, if any.
    const subjectText = evalCanonicalText(snap.primary?.content || prov.pageTitle || '').slice(0, 300);
    const key = subjectText
      ? saltedHash(salt, 'subject', snap.platform, evalCanonicalUsername(snap.primary?.username), subjectText)
      : saltedHash(salt, 'file', snap.platform, relative(paths.raw, file), snap.exportedAt);
    const fps = new Set(
      snap.comments
        .filter((c) => c.username && (c.content ?? '').length >= FINGERPRINT_MIN_CHARS)
        .map((c) => saltedHash(salt, 'fp', evalCanonicalUsername(c.username), dedupText(c.content ?? ''))),
    );
    snaps.push({ file, snap, prov, key, fps });
  }

  const parent = snaps.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const union = (a: number, b: number) => {
    parent[find(a)] = find(b);
  };
  for (let i = 0; i < snaps.length; i++) {
    for (let j = i + 1; j < snaps.length; j++) {
      const a = snaps[i]!;
      const b = snaps[j]!;
      if (a.snap.platform !== b.snap.platform) continue;
      if (a.key === b.key) {
        union(i, j);
        continue;
      }
      const [small, big] = a.fps.size <= b.fps.size ? [a.fps, b.fps] : [b.fps, a.fps];
      if (small.size === 0) continue;
      let shared = 0;
      for (const fp of small) if (big.has(fp)) shared++;
      if (shared >= Math.min(SAME_PAGE_SHARED, small.size)) union(i, j);
    }
  }

  const groups = new Map<number, typeof snaps>();
  snaps.forEach((s, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), s]));

  const pages: RawPage[] = [];
  for (const group of groups.values()) {
    // Browser exports first: on duplicates, the comment (and subject) the extension saw wins.
    const members = [...group].sort((a, b) => Number(b.prov.source === EXTENSION_SOURCE) - Number(a.prov.source === EXTENSION_SOURCE));
    // Deterministic thread id: the smallest member key.
    const threadAliases = [...new Set(members.map((m) => `t_${m.key}`))].sort();
    const threadId = threadAliases[0]!;
    const seen = new Set<string>();
    const comments: RawComment[] = [];
    members.forEach((m, k) => {
      // Page-local reply ids ("c12") restart in every export: keep them apart.
      const local = (id: string) => `m${k}:${id}`;
      for (const c of m.snap.comments) {
        if (!c.username || !c.content?.trim()) continue;
        const fp = saltedHash(salt, 'fp', evalCanonicalUsername(c.username), dedupText(c.content));
        if (seen.has(fp)) continue;
        seen.add(fp);
        const links = cleanLinks(c.links);
        const lag = c.captureLagSec;
        comments.push({
          username: c.username,
          content: c.content,
          ...(typeof c.timestamp === 'string' && c.timestamp ? { timestamp: c.timestamp } : {}),
          ...(links ? { links } : {}),
          ...(c.commentId ? { commentId: local(c.commentId) } : {}),
          ...(c.parentId ? { parentId: local(c.parentId) } : {}),
          ...(c.threadId ? { threadId: local(c.threadId) } : {}),
          fp,
          source: m.prov.source,
          surface: m.prov.surface,
          ...(typeof lag === 'number' && Number.isFinite(lag) && lag >= 0 ? { captureLagSec: Math.round(lag) } : {}),
        });
      }
    });
    pages.push({
      platform: members[0]!.snap.platform,
      threadId,
      threadAliases,
      primary: members.find((m) => m.snap.primary)?.snap.primary ?? null,
      comments,
      files: members.map((m) => relative(paths.dir, m.file)),
      ...(members.find((m) => m.prov.pageTitle) ? { pageTitle: members.find((m) => m.prov.pageTitle)!.prov.pageTitle } : {}),
      ...(members.find((m) => m.snap.pageKind) ? { pageKind: members.find((m) => m.snap.pageKind)!.snap.pageKind } : {}),
    });
  }
  pages.sort((a, b) => a.platform.localeCompare(b.platform) || a.threadId.localeCompare(b.threadId));
  return { pages, skipped };
}

// Small utilities

/** Deterministic PRNG (mulberry32) so queues and splits are reproducible. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(items: T[], rand: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** `--name value` / `--flag` parsing shared by the toolkit CLIs. */
export function parseFlags(argv: string[], known: Record<string, 'string' | 'number' | 'boolean'>): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const name = arg.replace(/^--/, '');
    const kind = known[name];
    if (!arg.startsWith('--') || !kind) throw new Error(`Unknown argument: ${arg}`);
    if (kind === 'boolean') {
      out[name] = true;
      continue;
    }
    const value = argv[++i];
    if (value === undefined) throw new Error(`${arg} needs a value`);
    if (kind === 'number') {
      const n = Number(value);
      if (!Number.isFinite(n)) throw new Error(`${arg} must be a number`);
      out[name] = n;
    } else out[name] = value;
  }
  return out;
}

export const isMain = (metaUrl: string): boolean => resolve(process.argv[1] ?? '') === fileURLToPath(metaUrl);

export function packageVersion(): string {
  try {
    return (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }).version;
  } catch {
    return 'unknown';
  }
}
