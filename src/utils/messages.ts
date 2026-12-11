import type { PageStats } from '../types';

/** Messages between the popup, the content script and the background worker. */
export const MESSAGE = {
  /** popup → tab: per-page counts and the tab's platform. */
  pageStats: 'spambotGuard:getPageStats',
  /** popup → tab: sanitized snapshot of the last scan. */
  pageSnapshot: 'spambotGuard:getPageSnapshot',
  /** tab → background: flagged accounts on the page and their worst level ("high" | "medium"), for the toolbar badge. */
  flaggedCount: 'spambotGuard:flaggedCount',
  /** tab → background: newly counted comments for this month's local totals. */
  monthlyStats: 'spambotGuard:monthlyStats',
} as const;

export type MessageType = (typeof MESSAGE)[keyof typeof MESSAGE];

export function isMessage(msg: unknown, type: MessageType): msg is { type: MessageType } & Record<string, unknown> {
  return typeof msg === 'object' && msg !== null && (msg as { type?: unknown }).type === type;
}

export interface PageStatsResponse {
  ok: true;
  stats: PageStats;
  /** "youtube", "reddit"…: lets the popup offer a per-site switch. */
  platform: string;
}

/**
 * Shown when the active tab has no content script: an unsupported site, or
 * a supported tab opened before install (Chrome injects on the next load).
 * The popup can't read the tab URL (no tabs permission), so it says both.
 */
export const NO_CONTENT_SCRIPT_MESSAGE = 'On YouTube, Reddit, X, TikTok, or Steam? Reload the tab to start scanning.';
