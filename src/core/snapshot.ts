/**
 * Page snapshot export — a sanitized, local-only JSON of what the extension
 * extracted from a page, for building labeled eval datasets.
 *
 * Allowlist, not blocklist: only the fields below ever leave this function.
 * Dropped on purpose: full URL (path/query can identify the viewer's
 * session or private pages), profile links, video ids, and every other
 * metadata field.
 */
import type { ContextLabel, DetectionResult, ExtractedData } from '../types';
import { getContextLabels } from './context-labels';
import { normalizeUsername } from './normalize';

export const SNAPSHOT_SCHEMA = 'spambot-guard/page-snapshot';
export const SNAPSHOT_SCHEMA_VERSION = 1;

/** Long comments are truncated — enough for heuristics, bounded file size. */
const MAX_CONTENT_CHARS = 5_000;

export interface SnapshotScore {
  trustScore: number;
  suspicionLevel: DetectionResult['suspicionLevel'];
  flags: string[];
}

export interface SnapshotComment {
  username: string | null;
  content: string | null;
  timestamp?: string;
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

export function buildSnapshot(input: SnapshotInput): PageSnapshot {
  const pick = (d: ExtractedData): SnapshotComment => {
    const out: SnapshotComment = {
      username: typeof d.username === 'string' ? d.username : null,
      content:
        typeof d.content === 'string' ? d.content.slice(0, MAX_CONTENT_CHARS) : null,
    };
    if (typeof d.timestamp === 'string' && d.timestamp) out.timestamp = d.timestamp;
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
    primary: input.primary ? pick(input.primary) : null,
    comments: input.comments.map(pick),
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
