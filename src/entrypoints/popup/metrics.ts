/**
 * The popup's two figures. The content script buckets authors by suspicion
 * level, which comes from the trust score alone (≥ 70 low, ≥ 40 medium,
 * else high), so caution + bot is exactly the `isFlagged` (< 70) count the
 * summary pill and the toolbar badge show. There is no "safe" figure: an
 * unflagged account is unflagged, not vouched for.
 */
import type { PageStats } from '../../types';

export interface PageMetrics {
  checked: number;
  flagged: number;
  caution: number;
  bot: number;
  /** Colour of the Flagged figure: neutral, amber, or red when anything is high. */
  tone: 'none' | 'caution' | 'danger';
}

export function pageMetrics(stats: PageStats): PageMetrics {
  const flagged = stats.caution + stats.bot;
  return {
    checked: stats.safe + flagged,
    flagged,
    caution: stats.caution,
    bot: stats.bot,
    tone: stats.bot > 0 ? 'danger' : stats.caution > 0 ? 'caution' : 'none',
  };
}
