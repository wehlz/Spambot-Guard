import type { ExtractedData } from '../types';

export interface CountedComment {
  data: Pick<ExtractedData, 'username' | 'content'>;
  scam: boolean;
  hidden: boolean;
}

export interface MonthlyCounts {
  checked: number;
  scamsFlagged: number;
  hidden: number;
}

/**
 * Remembers which comments on the current page are already in this month's
 * totals. Keyed by author and text rather than by scan entry: the scanner
 * re-reads a comment whenever anything inside it changes (replies
 * expanding, buttons re-rendering), and that must not count it again.
 */
export function monthlyCounter() {
  let checked = new Set<string>();
  let scams = new Set<string>();
  let hidden = new Set<string>();
  const firstTime = (seen: Set<string>, key: string): boolean => {
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  return {
    /** What these comments add to the totals; each comment counts once per page. */
    count(comments: Iterable<CountedComment>): MonthlyCounts {
      const delta = { checked: 0, scamsFlagged: 0, hidden: 0 };
      for (const comment of comments) {
        const key = `${comment.data.username}\u0001${comment.data.content ?? ''}`;
        if (firstTime(checked, key)) delta.checked += 1;
        if (comment.scam && firstTime(scams, key)) delta.scamsFlagged += 1;
        if (comment.hidden && firstTime(hidden, key)) delta.hidden += 1;
      }
      return delta;
    },
    reset(): void {
      checked = new Set();
      scams = new Set();
      hidden = new Set();
    },
  };
}
