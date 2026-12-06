/**
 * Launch audit regressions: coordinated link signals must not flag real
 * people sharing everyday links, and X timelines are not threads.
 */
import { describe, expect, it } from 'vitest';
import {
  coordinatePage,
  coordinationApplies,
  normalizeUsername,
  scoreComments,
  SIGNAL_FLAGS,
  type DetectionResult,
  type ExtractedData,
} from '../src/core';
import { COMMON_LINK_DESTINATIONS, forEachSimilarPair } from '../src/core/coordinator';

function scorePage(platform: string, url: string, rows: Array<[string, string]>, timestamps?: string[]) {
  const batch: ExtractedData[] = rows.map(([username, content], i) => ({
    username,
    content,
    platform,
    url,
    ...(timestamps ? { timestamp: timestamps[i] } : {}),
  }));
  const map = scoreComments(batch, null);
  coordinatePage(map, batch, platform, null);
  return (u: string): DetectionResult => map.get(normalizeUsername(u))!;
}

const LINK_FLAGS = [SIGNAL_FLAGS.coDomain, SIGNAL_FLAGS.coUrl];

describe('audit FP #1: everyday links are not a coordinated push', () => {
  it('X home feed: four people sharing their own Substack posts (one handle ends in digits)', () => {
    const rows: Array<[string, string]> = [
      ['maria_writes', 'New post on why city budgets keep slipping mariaw.substack.com/p/city-budg…'],
      ['jdoe1994', 'Wrote up my notes from the conference jdoe.substack.com/p/notes-from…'],
      ['econ_kat2207', 'This week: rents, wages and the gap kateconomics.substack.com/p/rents-wa…'],
      ['bobsmith', 'My review of the new phone bob.substack.com/p/phone-revi…'],
    ];
    const get = scorePage('twitter', 'https://x.com/home', rows);
    for (const [u] of rows) {
      expect(get(u).flags.filter((f) => LINK_FLAGS.includes(f as never))).toEqual([]);
      expect(get(u).trustScore).toBeGreaterThanOrEqual(70);
    }
    // The handle that used to turn yellow: digits alone stay unflagged.
    expect(get('econ_kat2207').suspicionLevel).toBe('low');
  });

  it('Reddit r/BuyItForLife: four people recommending different Amazon products', () => {
    const rows: Array<[string, string]> = [
      ['kettle_fan', 'I have had this one for 8 years https://www.amazon.com/dp/B000111AAA no complaints'],
      ['Hungry_Otter_4821', 'Mine is this https://www.amazon.com/dp/B000222BBB works fine'],
      ['mike_t_8812', 'Go for https://www.amazon.com/dp/B000333CCC honestly the best'],
      ['sarah_k', 'https://www.amazon.com/dp/B000444DDD this one, steel inside'],
    ];
    const get = scorePage('reddit', 'https://www.reddit.com/r/BuyItForLife/comments/abc/best_kettle/', rows);
    for (const [u] of rows) {
      expect(get(u).flags.filter((f) => LINK_FLAGS.includes(f as never))).toEqual([]);
      expect(get(u).trustScore).toBeGreaterThanOrEqual(70);
    }
    expect(get('mike_t_8812').suspicionLevel).toBe('low');
  });

  it.each([
    ['Spotify tracks', (i: number) => `open.spotify.com/track/abc${i}`],
    ['Instagram posts', (i: number) => `https://www.instagram.com/p/xyz${i}/`],
    ['LinkedIn posts', (i: number) => `https://www.linkedin.com/posts/someone-${i}`],
    ['Medium articles', (i: number) => `https://medium.com/@writer/post-${i}`],
    ['Bluesky posts', (i: number) => `https://bsky.app/profile/a${i}.bsky.social/post/1`],
    ['Apple Podcasts episodes', (i: number) => `https://podcasts.apple.com/us/podcast/show/id${i}`],
    ['news articles', (i: number) => `https://www.nytimes.com/2026/12/0${i + 1}/world/story.html`],
    ['Bandcamp albums', (i: number) => `https://artist${i}.bandcamp.com/album/first`],
  ])('four accounts sharing different %s → no link swarm', (_k, link) => {
    // Distinct wording: identical text would (rightly) be copypasta.
    const lines = ['Thought you might like this one', 'This is my favourite lately', 'Been on repeat all week:', 'Mine, if anyone cares'];
    const rows: Array<[string, string]> = ['ann_lee', 'ben_ortiz', 'cara_m', 'dev_patel'].map((u, i) => [
      u,
      `${lines[i]} ${link(i)}`,
    ]);
    const get = scorePage('reddit', 'https://www.reddit.com/r/music/comments/x/y/', rows);
    for (const [u] of rows) expect(get(u).flags).toEqual([]);
  });

  it('positive control: an unknown promo site pushed by four accounts still fires', () => {
    const rows: Array<[string, string]> = ['ann_lee', 'ben_ortiz', 'cara_m', 'dev_patel'].map((u, i) => [
      u,
      `Huge returns this week, look: quickprofit-signals.xyz/offer${i}`,
    ]);
    const get = scorePage('youtube', 'https://www.youtube.com/watch?v=abc', rows);
    for (const [u] of rows) expect(get(u).flags).toContain(SIGNAL_FLAGS.coDomain);
  });

  it('positive control: shorteners and messaging invites stay covered', () => {
    for (const host of ['bit.ly', 'amzn.to', 't.me', 'wa.me', 'discord.gg', 'linktr.ee', 'tinyurl.com']) {
      expect(COMMON_LINK_DESTINATIONS.has(host)).toBe(false);
    }
    const rows: Array<[string, string]> = ['ann_lee', 'ben_ortiz', 'cara_m'].map((u) => [u, 'Look at this https://bit.ly/3xYzAbC']);
    const get = scorePage('youtube', 'https://www.youtube.com/watch?v=abc', rows);
    for (const [u] of rows) expect(get(u).flags).toContain(SIGNAL_FLAGS.coUrl);
  });
});

describe('audit FP #1: X coordination runs on post pages only', () => {
  it.each([
    ['https://x.com/home', false],
    ['https://x.com/search?q=budget&src=typed_query', false],
    ['https://x.com/i/lists/1234567890', false],
    ['https://x.com/explore', false],
    ['https://x.com/maria_writes', false],
    ['https://x.com/maria_writes/status/1866000000000000000', true],
    ['https://twitter.com/jdoe1994/status/123', true],
  ])('twitter %s → %s', (url, expected) => {
    expect(coordinationApplies('twitter', url)).toBe(expected);
  });

  it('every other platform is scanned as a thread', () => {
    for (const [platform, url] of [
      ['youtube', 'https://www.youtube.com/watch?v=abc'],
      ['reddit', 'https://www.reddit.com/r/x/comments/1/y/'],
      ['tiktok', 'https://www.tiktok.com/@a/video/1'],
      ['steam', 'https://steamcommunity.com/id/someone'],
    ]) {
      expect(coordinationApplies(platform!, url!)).toBe(true);
    }
  });
});

describe('prefix-filtered similarity join', () => {
  /** Deterministic PRNG (mulberry32). */
  function rng(seed: number) {
    return () => {
      seed |= 0;
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const jaccard = (a: ReadonlySet<string>, b: ReadonlySet<string>) => {
    if (a.size === 0 || b.size === 0) return 0;
    let i = 0;
    for (const w of a) if (b.has(w)) i++;
    return i / (a.size + b.size - i);
  };

  it.each([0.5, 0.55, 0.7])('finds exactly the pairs an all-pairs loop finds (threshold %s)', (threshold) => {
    const rand = rng(42 + threshold * 100);
    const vocab = Array.from({ length: 40 }, (_, i) => `w${i}`);
    const base = Array.from({ length: 12 }, () => new Set(vocab.filter(() => rand() < 0.25)));
    // Near-copies of a few bases plus random sets, so pairs land on both sides of the threshold.
    const sets = Array.from({ length: 120 }, (_, i) => {
      const s = new Set(base[i % base.length]!);
      for (const w of vocab) if (rand() < 0.08) (s.has(w) ? s.delete(w) : s.add(w));
      return i % 7 === 0 ? new Set<string>() : s;
    });
    const expected: string[] = [];
    for (let i = 0; i < sets.length; i++) {
      for (let j = i + 1; j < sets.length; j++) if (jaccard(sets[i]!, sets[j]!) >= threshold) expected.push(`${i}-${j}`);
    }
    const found: string[] = [];
    forEachSimilarPair(sets, threshold, () => false, (i, j) => found.push(`${Math.min(i, j)}-${Math.max(i, j)}`));
    expect(expected.length).toBeGreaterThan(20);
    expect(found.sort()).toEqual(expected.sort());
  });
});

describe('burst detection keeps its meaning under the comparison cap', () => {
  const minute = 60_000;
  const at = (min: number) => new Date(Date.UTC(2026, 11, 6, 12, 0) + min * minute).toISOString();
  const TEMPLATE = 'Grab the limited bonus code before tonight ends';
  const others: Array<[string, string]> = [
    ['calm_reader', 'Really enjoyed the part about the history of the bridge'],
    ['other_person', 'Does anyone know where the second clip was filmed?'],
  ];

  it('three posts in five minutes, two of them the same template → burst', () => {
    const rows: Array<[string, string]> = [
      ['promo_acct', `${TEMPLATE} friends`],
      ['promo_acct', 'Completely unrelated thought about lunch today folks'],
      ['promo_acct', `${TEMPLATE} everyone`],
      ...others,
    ];
    const get = scorePage('reddit', 'https://www.reddit.com/r/x/comments/1/y/', rows, [at(0), at(1), at(2), at(3), at(4)]);
    expect(get('promo_acct').flags).toContain(SIGNAL_FLAGS.burst);
  });

  it('similar posts that never share a 5-minute window with a third post → no time burst', () => {
    const rows: Array<[string, string]> = [
      ['quick_replier', 'Thanks for answering my question about the tires earlier'],
      ['quick_replier', 'Also the brakes were replaced last spring so they are fine'],
      ['quick_replier', 'Honestly the tires question is answered thanks a lot'],
      ...others,
    ];
    const get = scorePage('reddit', 'https://www.reddit.com/r/x/comments/1/y/', rows, [at(0), at(20), at(40), at(41), at(42)]);
    expect(get('quick_replier').flags).not.toContain(SIGNAL_FLAGS.burst);
  });
});
