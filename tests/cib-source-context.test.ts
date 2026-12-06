/**
 * Coordinated amplification + source context (core):
 *  - spoofed news domains (Cyrillic / Punycode / digit tricks / Doppelgänger TLDs)
 *  - co-URL and co-domain link swarms, never double-counted
 *  - shock framing: 0 alone, +15 only on top of coordination
 *  - neutral context labels that never touch the score
 */
import { describe, expect, it } from 'vitest';
import {
  coordinatePage,
  decodePunycodeLabel,
  detectSpoofedNewsDomain,
  extractUrls,
  getContextLabels,
  hasManipulativeFraming,
  normalizeUsername,
  runDetection,
  scoreComments,
  SIGNAL_FLAGS,
} from '../src/core';
import type { DetectionResult, ExtractedData } from '../src/types';

const SPOOF = 'Lookalike / spoofed news domain';
const detect = (content: string, username = 'reader') =>
  runDetection({ username, content, platform: 'reddit', url: 'https://www.reddit.com/r/news/comments/1/' });

describe('spoofed news domains (+50)', () => {
  it.each([
    ['Cyrillic а', 'Read this: wаshingtonpost.com/politics/2026/leak'],
    ['Punycode', 'Full story at xn--reutrs-kva.com/world/article'],
    ['digit trick', 'Source: reuter5.com/markets/xyz'],
    ['Doppelgänger TLD', 'They admitted it: washingtonpost.pm/opinion/123'],
  ])('%s fires once at +50', (_kind, text) => {
    const r = detect(text);
    expect(r.flags.filter((f) => f.startsWith(SPOOF))).toHaveLength(1);
    expect(r.flags.some((f) => f.startsWith('Lookalike domain ('))).toBe(false); // no double count
    expect(r.trustScore).toBe(50);
  });

  it.each([
    'https://www.reuters.com/world/europe/story-2026-11-30/',
    'world.reuters.com has the live blog',
    'https://www.bbc.co.uk/news/uk-12345',
    'apnews.com/article/abc and nytimes.com/2026/11/30/us/x.html',
    'forbes.it and dw.de are their own editions',
    'node.js, e.g. U.S. readers',
  ])('genuine outlets / editions / prose never fire: %s', (text) => {
    const r = detect(text);
    expect(r.flags).toEqual([]);
    expect(r.trustScore).toBe(100);
    expect(detectSpoofedNewsDomain(text)).toBeNull();
  });

  it('Punycode decoder matches RFC 3492 (and the inputs above)', () => {
    expect(decodePunycodeLabel('xn--mnchen-3ya')).toBe('münchen');
    expect(decodePunycodeLabel('xn--reutrs-kva')).toBe('reuêtrs');
    expect(decodePunycodeLabel('xn--wshingtonpost-w1k')).toBe('wаshingtonpost');
    expect(decodePunycodeLabel('reuters')).toBe('reuters');
  });
});

// ---------------------------------------------------------------------------
// Link swarms
// ---------------------------------------------------------------------------

const PAGE = 'https://www.youtube.com/watch?v=abc123';
const T0 = Date.UTC(2026, 10, 1);
const TOPICS = [
  'the council vote on the new bus lanes next spring',
  'why the bakery downtown closed after forty years',
  'how the river cleanup volunteers organized last weekend',
  'what the school board said about lunch prices',
  'the stadium renovation budget and who pays for it',
  'the library extending weekend hours for students',
];
let n = 0;
function c(username: string, content: string): ExtractedData {
  n += 1;
  return { username, content, platform: 'youtube', url: PAGE, timestamp: new Date(T0 + n * 86_400_000).toISOString() };
}
const NAMES = ['maple_reader', 'quiet_heron', 'river_otter', 'amber_fox', 'cedar_owl', 'misty_lake'];

function scorePage(comments: ExtractedData[]): Map<string, DetectionResult> {
  const map = scoreComments(comments, null);
  coordinatePage(map, comments, 'youtube', null);
  return map;
}
const get = (map: Map<string, DetectionResult>, u: string) => map.get(normalizeUsername(u))!;

describe('co-URL / co-domain swarms', () => {
  it('normalization strips www., tracking params and trailing slashes', () => {
    const [a] = extractUrls('https://www.dailytruthwire.com/story/abc/?utm_source=tw&fbclid=1&id=7#x');
    expect(a!.normalized).toBe('dailytruthwire.com/story/abc?id=7');
  });

  it('3 accounts posting the same URL (different utm tags) → co-URL on each', () => {
    const page = [
      c(NAMES[0]!, `Interesting read on ${TOPICS[0]} https://www.dailytruthwire.com/story/abc?utm_source=tw`),
      c(NAMES[1]!, `Worth a look regarding ${TOPICS[1]} dailytruthwire.com/story/abc/?utm_medium=social`),
      c(NAMES[2]!, `Everyone should see this about ${TOPICS[2]} https://dailytruthwire.com/story/abc`),
    ];
    const map = scorePage(page);
    for (const u of NAMES.slice(0, 3)) {
      const r = get(map, u);
      expect(r.flags).toContain(SIGNAL_FLAGS.coUrl);
      expect(r.flags).not.toContain(SIGNAL_FLAGS.coDomain);
      // One signal alone keeps an otherwise clean account green (70).
      expect(r.trustScore).toBe(70);
    }
  });

  it('4 accounts linking different pages of one site → co-domain on each', () => {
    const page = NAMES.slice(0, 4).map((u, i) => c(u, `More on ${TOPICS[i]} here: patriotwire.net/a${i + 1}`));
    const map = scorePage(page);
    for (const u of NAMES.slice(0, 4)) {
      expect(get(map, u).flags).toContain(SIGNAL_FLAGS.coDomain);
      expect(get(map, u).trustScore).toBe(75);
    }
  });

  it('never both: co-URL accounts are not also counted in a co-domain push for that site', () => {
    const page = [
      ...NAMES.slice(0, 3).map((u, i) => c(u, `About ${TOPICS[i]}: patriotwire.net/same-story`)),
      c(NAMES[3]!, `And about ${TOPICS[3]}: patriotwire.net/other-story`),
    ];
    const map = scorePage(page);
    for (const u of NAMES.slice(0, 3)) {
      expect(get(map, u).flags).toContain(SIGNAL_FLAGS.coUrl);
      expect(get(map, u).flags).not.toContain(SIGNAL_FLAGS.coDomain);
    }
    expect(get(map, NAMES[3]!).flags).toContain(SIGNAL_FLAGS.coDomain);
  });

  it.each([
    ['bare youtube.com', () => 'check youtube.com'],
    // Real UCI regression: genuine viewers pasting the same video link.
    ['the same YouTube video', () => 'PSY - GANGNAM STYLE (강남스타일) M/V: http://youtu.be/9bZkp7q19f0'],
    ['the same Wikipedia article', () => 'see https://en.wikipedia.org/wiki/Bus_rapid_transit'],
    ['different Wikipedia articles', (i: number) => `see https://en.wikipedia.org/wiki/Topic_${i}`],
    ['the page itself (timestamp stripped)', () => 'at https://www.youtube.com/watch?v=abc123&t=95s'],
  ])('5 accounts linking %s → no link swarm, score 100', (_k, link) => {
    const page = NAMES.slice(0, 5).map((u, i) => c(u, `On ${TOPICS[i]}, ${(link as (i: number) => string)(i)}`));
    const map = scorePage(page);
    for (const u of NAMES.slice(0, 5)) {
      expect(get(map, u).flags).toEqual([]);
      expect(get(map, u).trustScore).toBe(100);
    }
  });
});

describe('shock framing: 0 alone, +15 only with coordination', () => {
  const RAGE = 'THIS IS AN ABSOLUTE DISGRACE AND EVERY ONE OF THEM SHOULD RESIGN TODAY';
  const SIREN = '\u{1F6A8} BREAKING: the bridge on 5th street just closed, avoid the area';

  it('the helper recognizes both styles', () => {
    expect(hasManipulativeFraming(RAGE)).toBe(true);
    expect(hasManipulativeFraming(SIREN)).toBe(true);
    expect(hasManipulativeFraming('I am breaking my own record this week, wish me luck')).toBe(false);
    // Real UCI regression: a pasted song title + link is not a rant.
    expect(hasManipulativeFraming('PSY - GANGNAM STYLE (강남스타일) M/V: http://youtu.be/9bZkp7q19f0')).toBe(false);
  });

  it('a lone angry human: no framing flag, no coordination penalty', () => {
    const page = [c('angry_eyewitness', RAGE), c('siren_poster', SIREN), c(NAMES[0]!, `Calm note on ${TOPICS[0]}`)];
    const map = scorePage(page);
    expect(get(map, 'angry_eyewitness').flags).toEqual(['All caps content (spam indicator)']); // existing +10 only
    expect(get(map, 'angry_eyewitness').trustScore).toBe(90);
    expect(get(map, 'siren_poster').flags).toEqual([]);
    expect(get(map, 'siren_poster').trustScore).toBe(100);
  });

  it('framing adds exactly +15 to accounts already in a link swarm', () => {
    const swarm = (framed: boolean) =>
      scorePage(
        NAMES.slice(0, 3).map((u, i) =>
          c(u, `${framed ? '\u{1F6A8}\u{1F6A8} BREAKING ' : ''}${TOPICS[i]} https://dailytruthwire.com/story/xyz`),
        ),
      );
    const plain = swarm(false);
    const framed = swarm(true);
    for (const u of NAMES.slice(0, 3)) {
      expect(get(plain, u).trustScore).toBe(70);
      expect(get(framed, u).flags).toContain(SIGNAL_FLAGS.framing);
      expect(get(plain, u).trustScore - get(framed, u).trustScore).toBe(15);
    }
  });
});

describe('neutral source-context labels', () => {
  it('@rt_com: state-media label, trust 100, no flags', () => {
    const r = runDetection({ username: '@RT_com', content: 'Our latest report on the summit.', platform: 'twitter', url: 'x' });
    expect(r.trustScore).toBe(100);
    expect(r.flags).toEqual([]);
    expect(r.suspicionLevel).toBe('low');
    expect(r.contextLabels).toEqual([
      expect.objectContaining({ kind: 'state-media', label: 'State media', source: '@rt_com', via: 'account' }),
    ]);
  });

  it('@theonion: satire label, trust 100, no flags', () => {
    const r = runDetection({ username: '@TheOnion', content: 'Area man has thoughts.', platform: 'twitter', url: 'x' });
    expect(r.trustScore).toBe(100);
    expect(r.flags).toEqual([]);
    expect(r.contextLabels?.[0]).toMatchObject({ kind: 'satire', label: 'Satire' });
  });

  it('a human LINKING state media gets a link label and an unchanged score', () => {
    const r = runDetection({ username: 'jane_doe', content: 'Here is how they framed it: https://www.rt.com/news/12345-title/', platform: 'reddit', url: 'x' });
    expect(r.trustScore).toBe(100);
    expect(r.flags).toEqual([]);
    expect(r.contextLabels).toEqual([expect.objectContaining({ kind: 'state-media', via: 'link', source: 'rt.com' })]);
  });

  it('exact matches only: fan / lookalike handles and unrelated sites get nothing', () => {
    expect(getContextLabels({ username: '@rt_com_fan', content: 'hi', profileLink: undefined })).toEqual([]);
    expect(getContextLabels({ username: 'reader', content: 'see art.com and court.com', profileLink: undefined })).toEqual([]);
  });

  it('labels never change the score: same score with and without the label', () => {
    const labelled = runDetection({ username: '@RT_com', content: 'DM me for the details', platform: 'twitter', url: 'x' });
    const plain = runDetection({ username: '@somebody', content: 'DM me for the details', platform: 'twitter', url: 'x' });
    expect(labelled.contextLabels).toHaveLength(1);
    expect(labelled.trustScore).toBe(plain.trustScore);
    expect(labelled.flags).toEqual(plain.flags);
  });
});
