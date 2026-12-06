/**
 * Page snapshot export — a sanitized, local-only JSON of what the extension
 * extracted from a page, for building labeled eval datasets.
 *
 * Allowlist, not blocklist: only the fields below ever leave this function.
 * Dropped on purpose: full URL (path/query can identify the viewer's
 * session or private pages), profile links (only the page author's bare
 * handle is kept), video ids, link query strings / fragments, and every
 * other metadata field.
 *
 * Kept so eval scores exactly what the browser scored: each comment's links
 * (anchor text + real destination, query stripped) for the disguised-link
 * and anchor-only lookalike checks, the page author's handle for creator
 * impersonation, and the page kind (from the URL path, never the path).
 */
import type { ContextLabel, DetectionResult, ExtractedData, PageLink } from '../types';
import { getContextLabels } from './context-labels';
import { handleFromProfileLink } from './impersonation';
import { normalizeUsername } from './normalize';

export const SNAPSHOT_SCHEMA = 'spambot-guard/page-snapshot';
export const SNAPSHOT_SCHEMA_VERSION = 1;

/** Long comments are truncated — enough for heuristics, bounded file size. */
const MAX_CONTENT_CHARS = 5_000;
const MAX_LINKS = 10;
const MAX_LINK_TEXT = 300;

export interface SnapshotScore {
  trustScore: number;
  suspicionLevel: DetectionResult['suspicionLevel'];
  flags: string[];
}

export interface SnapshotComment {
  username: string | null;
  content: string | null;
  timestamp?: string;
  /** Links in the comment: anchor text + destination (scheme, host, path; no query / fragment). */
  links?: PageLink[];
  /** Page author only: bare handle from the profile link ("mkbhd"), never the URL. */
  handle?: string;
  /** Page-local reply structure (no platform ids): lets labeled chains be evaluated. */
  commentId?: string;
  parentId?: string;
  threadId?: string;
  /** What the extension showed for this user when the snapshot was taken. */
  score?: SnapshotScore;
  /**
   * Neutral source-context matches for THIS comment (account or linked
   * outlet), when any. Context only: never part of the score.
   */
  contextLabels?: Array<Pick<ContextLabel, 'kind' | 'label' | 'source' | 'via'>>;
}

export interface PageSnapshot {
  schema: typeof SNAPSHOT_SCHEMA;
  schemaVersion: typeof SNAPSHOT_SCHEMA_VERSION;
  exportedAt: string;
  extensionVersion?: string;
  configVersion?: string;
  platform: string;
  /** Hostname only, e.g. "www.youtube.com". */
  host: string;
  /** What kind of page, from the URL path only ("watch", "short", "tweet", "post" …). */
  pageKind?: PageKind;
  /** Page subject (video owner / post author), if extracted. */
  primary: SnapshotComment | null;
  comments: SnapshotComment[];
}

export interface SnapshotInput {
  platform: string;
  url: string;
  comments: ExtractedData[];
  primary?: ExtractedData | null;
  /** Normalized username → displayed result (optional, for context). */
  results?: Map<string, DetectionResult>;
  extensionVersion?: string;
  configVersion?: string;
  now?: Date;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

export type PageKind =
  | 'watch'
  | 'short'
  | 'channel'
  | 'tweet'
  | 'post'
  | 'subreddit'
  | 'video'
  | 'profile'
  | 'discussion'
  | 'workshop'
  | 'review'
  | 'group'
  | 'other';

/** Page kind from the URL path alone (the path itself is never exported). */
export function pageKindOf(platform: string, url: string): PageKind {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return 'other';
  }
  switch (platform) {
    case 'youtube':
      if (/^\/shorts\//.test(path)) return 'short';
      if (/^\/(watch|live\/)/.test(path)) return 'watch';
      if (/^\/(@|channel\/|c\/|user\/)/.test(path)) return 'channel';
      return 'other';
    case 'twitter':
      if (/^\/[^/]+\/status\/\d+/.test(path)) return 'tweet';
      if (/^\/(home|explore|search|notifications|messages|i|settings)(\/|$)/.test(path)) return 'other';
      if (/^\/[A-Za-z0-9_]{1,15}\/?$/.test(path)) return 'profile';
      return 'other';
    case 'reddit':
      if (/^\/r\/[^/]+\/comments\//.test(path)) return 'post';
      if (/^\/(u|user)\/[^/]+/.test(path)) return 'profile';
      if (/^\/r\/[^/]+\/?$/.test(path)) return 'subreddit';
      return 'other';
    case 'tiktok':
      if (/^\/@[^/]+\/(video|photo)\//.test(path)) return 'video';
      if (/^\/@[^/]+\/?$/.test(path)) return 'profile';
      return 'other';
    case 'steam':
      if (/\/discussions(\/|$)/.test(path)) return 'discussion';
      if (/^\/sharedfiles\/filedetails/.test(path)) return 'workshop';
      if (/\/(recommended|reviews)(\/|$)/.test(path)) return 'review';
      if (/^\/groups\//.test(path)) return 'group';
      if (/^\/(id|profiles)\/[^/]+\/?$/.test(path)) return 'profile';
      return 'other';
    default:
      return 'other';
  }
}

/** A comment link as exported: http(s) destination without query, fragment or credentials. */
export function snapshotLink(link: PageLink): PageLink | null {
  let url: URL;
  try {
    url = new URL(link.href);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  return { text: String(link.text ?? '').slice(0, MAX_LINK_TEXT), href: `${url.protocol}//${url.host}${url.pathname}` };
}

/** Bare handle from a profile link (letters, digits, `_ . -` only), or undefined. */
function snapshotHandle(profileLink: string | undefined): string | undefined {
  const handle = handleFromProfileLink(profileLink);
  return /^[\p{L}\p{N}_.-]{1,64}$/u.test(handle) ? handle : undefined;
}

export function buildSnapshot(input: SnapshotInput): PageSnapshot {
  const pick = (d: ExtractedData, isPrimary = false): SnapshotComment => {
    const out: SnapshotComment = {
      username: typeof d.username === 'string' ? d.username : null,
      content:
        typeof d.content === 'string' ? d.content.slice(0, MAX_CONTENT_CHARS) : null,
    };
    if (typeof d.timestamp === 'string' && d.timestamp) out.timestamp = d.timestamp;
    const links = (Array.isArray(d.links) ? d.links : [])
      .slice(0, MAX_LINKS)
      .map(snapshotLink)
      .filter((l): l is PageLink => l !== null);
    if (links.length > 0) out.links = links;
    if (isPrimary) {
      const handle = snapshotHandle(d.profileLink);
      if (handle) out.handle = handle;
    }
    for (const k of ['commentId', 'parentId', 'threadId'] as const) {
      const v = d[k];
      if (typeof v === 'string' && /^c\d{1,9}$/.test(v)) out[k] = v;
    }
    const labels = getContextLabels(d);
    if (labels.length > 0) {
      out.contextLabels = labels.map(({ kind, label, source, via }) => ({ kind, label, source, via }));
    }
    const r = input.results?.get(normalizeUsername(d.username));
    if (r) {
      out.score = {
        trustScore: r.trustScore,
        suspicionLevel: r.suspicionLevel,
        flags: [...r.flags],
      };
    }
    return out;
  };

  return {
    schema: SNAPSHOT_SCHEMA,
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    exportedAt: (input.now ?? new Date()).toISOString(),
    ...(input.extensionVersion ? { extensionVersion: input.extensionVersion } : {}),
    ...(input.configVersion ? { configVersion: input.configVersion } : {}),
    platform: input.platform,
    host: hostOf(input.url),
    pageKind: pageKindOf(input.platform, input.url),
    primary: input.primary ? pick(input.primary, true) : null,
    comments: input.comments.map((c) => pick(c)),
  };
}

/** Runtime check for files fed back into the eval importer. */
export function isPageSnapshot(value: unknown): value is PageSnapshot {
  const v = value as Partial<PageSnapshot> | null;
  return (
    typeof v === 'object' &&
    v !== null &&
    v.schema === SNAPSHOT_SCHEMA &&
    typeof v.platform === 'string' &&
    Array.isArray(v.comments)
  );
}
