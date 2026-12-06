/**
 * Worst-case latency guards (launch audit P1 #1 and #2). Adversarial
 * comments used to cost up to ~420 ms each (quadratic regexes on 10,000-char
 * dotted walls) and one account posting 400 distinct comments in five
 * minutes cost ~2.2 s in one step. Budgets are generous for slow CI runners;
 * typical times are a few milliseconds.
 */
import { describe, expect, it } from 'vitest';
import { coordinatePage, hasManipulativeFraming, runDetection, scoreComments, type ExtractedData } from '../src/core';

const BUDGET_MS = 50;
const N = 10_000;
const wall = (unit: string, tail = '') => unit.repeat(Math.ceil(N / unit.length)).slice(0, N - tail.length) + tail;

const WALLS: Array<[string, string]> = [
  ['1.1.1…', wall('1.')],
  ['a.a.a… (no TLD at the end)', wall('a.', '1')],
  ['c.c.c… spaced letters', wall('c.')],
  ['a-a.a-a… hyphenated labels', wall('a-a.')],
  ['1,1,1… after a $', `$${wall('1,')} to `],
  ['mixed Cyrillic сa.сa.', wall('сa.')],
  ['xn--aa. Punycode labels', wall('xn--aa.')],
  ['ä.ä.ä… non-ASCII labels', wall('ä.')],
  ['zero-width spam', wall('a​')],
  ['no spaces at all', wall('a')],
  ['discord: + 10k letters', `discord: ${wall('a')}`],
];

let unique = 0;
/** Score `text` fresh (memo caches keyed by text), return the elapsed ms. */
function timeComment(text: string): number {
  const content = `${text} ${unique++}`;
  const start = performance.now();
  runDetection({ username: 'someone', content, platform: 'youtube', url: 'https://www.youtube.com/watch?v=x' });
  hasManipulativeFraming(content);
  return performance.now() - start;
}

describe('adversarial 10,000-char comments stay under the per-comment budget', () => {
  // JIT warm-up, so the first case doesn't pay for compiling every regex.
  for (const [, text] of WALLS) timeComment(text.slice(0, 500));

  it.each(WALLS)('%s', (_name, text) => {
    const ms = timeComment(text);
    expect(ms).toBeLessThan(BUDGET_MS);
  });
});

describe('one account posting 400 distinct comments in five minutes', () => {
  const page = (variant: string): ExtractedData[] => {
    const now = Date.UTC(2026, 11, 6, 12, 0);
    const comments: ExtractedData[] = Array.from({ length: 400 }, (_, i) => ({
      username: 'solo_poster',
      content: `unique words number ${i} alpha${i}${variant} beta${i} gamma${i} delta${i} eps${i}`,
      platform: 'reddit',
      url: 'https://www.reddit.com/r/x/comments/1/y/',
      timestamp: new Date(now - i * 500).toISOString(),
    }));
    comments.push(
      { username: 'reader_a', content: 'nice', platform: 'reddit', url: '' },
      { username: 'reader_b', content: 'agreed', platform: 'reddit', url: '' },
    );
    return comments;
  };
  const coordinate = (batch: ExtractedData[]) => {
    const map = scoreComments(batch, null);
    const start = performance.now();
    coordinatePage(map, batch, 'reddit', null);
    return performance.now() - start;
  };

  it(`coordinates the page in under ${BUDGET_MS} ms`, () => {
    coordinate(page('warm'));
    expect(coordinate(page('timed'))).toBeLessThan(BUDGET_MS);
  });
});
