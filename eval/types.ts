import type { PageLink } from '../src/core';

/**
 * One labeled (or not-yet-labeled) comment in an eval dataset (.jsonl, one
 * record per line). Records sharing a `pageId` within a file are scored as
 * one page, so coordination signals are exercised exactly as in the browser.
 */
export interface EvalRecord {
  /** Unique across all datasets. */
  id: string;
  platform: string;
  /** Records with the same pageId (in one file) form one page. Default: own id. */
  pageId?: string;
  username: string | null;
  content: string | null;
  timestamp?: string;
  /** Page subject (video owner / post author). At most one per page. */
  isOp?: boolean;
  /** Reply structure (records sharing a threadId are one reply chain). */
  threadId?: string;
  parentId?: string;
  /** Links in the comment (anchor text + destination), as the browser extracted them. */
  links?: PageLink[];
  /** Page subject only: the author's bare handle (from the profile link), for creator impersonation. */
  profileHandle?: string;
  /** Ground truth. `null` = not labeled yet (skipped by metrics, counted). */
  label: 'bot' | 'human' | null;
  /** Where the record came from, e.g. "synthetic-seed", "snapshot". */
  source: string;
  note?: string;
  /** Optional: what the extension showed when the snapshot was taken. */
  hint?: { trustScore?: number; suspicionLevel?: string; flags?: string[] };
}

export type Label = 'bot' | 'human';

export interface Prediction {
  id: string;
  /** Stable grouping key for one account on one page/thread. */
  accountKey?: string;
  label: Label;
  platform: string;
  source: string;
  trustScore: number;
  suspicionLevel: 'low' | 'medium' | 'high';
  flags: string[];
  /** Private toolkit only: where the comment was collected (extension, yt-dlp, arctic-shift …). */
  dataSource?: string;
  /** Private toolkit only: page kind (watch, short, post, tweet …). */
  pageKind?: string;
}
