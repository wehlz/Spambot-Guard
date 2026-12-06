import { describe, expect, it } from 'vitest';
import { buildSnapshot, isPageSnapshot, runDetection } from '../src/core';
import type { ExtractedData } from '../src/types';

const PAGE_URL =
  'https://www.youtube.com/watch?v=SECRETVID&list=PLprivate&t=42&si=sessiontoken123';

function comment(over: Partial<ExtractedData> = {}): ExtractedData {
  return {
    username: '@viewer',
    content: 'Nice video',
    platform: 'youtube',
    url: PAGE_URL,
    timestamp: '3 hours ago',
    profileLink: 'https://www.youtube.com/@viewer',
    metadata: { videoId: 'SECRETVID', accountAge: 3, pageType: 'watch' },
    ...over,
  };
}

describe('page snapshot sanitizer', () => {
  const primary = comment({ username: 'Creator', content: null });
  const results = new Map([['@viewer'.slice(1), runDetection(comment())]]);
  const snap = buildSnapshot({
    platform: 'youtube',
    url: PAGE_URL,
    comments: [comment(), comment({ username: 'u/other', content: 'x'.repeat(6000) })],
    primary,
    results,
    extensionVersion: '1.0.0',
    configVersion: '1.2.0',
    now: new Date('2026-11-30T12:00:00Z'),
  });
  const json = JSON.stringify(snap);

  it('keeps only hostname and the page kind — no path, query, video id or session params', () => {
    expect(snap.host).toBe('www.youtube.com');
    expect(snap.pageKind).toBe('watch');
    for (const leak of ['/watch', 'SECRETVID', 'PLprivate', 'sessiontoken123', 't=42']) {
      expect(json).not.toContain(leak);
    }
  });

  it('drops profile links, page URLs and all metadata (allowlist)', () => {
    expect(json).not.toContain('profileLink');
    expect(snap.primary!.handle).toBe('viewer');
    expect(snap.comments[0]).not.toHaveProperty('handle');
    expect(json).not.toContain('https://');
    expect(json).not.toContain('metadata');
    expect(json).not.toContain('accountAge');
    expect(Object.keys(snap.comments[0]!).sort()).toEqual(['content', 'score', 'timestamp', 'username']);
  });

  it('keeps extracted comment batch + platform + displayed score', () => {
    expect(snap).toMatchObject({
      schema: 'spambot-guard/page-snapshot',
      schemaVersion: 1,
      platform: 'youtube',
      exportedAt: '2026-11-30T12:00:00.000Z',
      primary: { username: 'Creator', content: null },
    });
    expect(snap.comments).toHaveLength(2);
    expect(snap.comments[0]).toMatchObject({ username: '@viewer', content: 'Nice video', timestamp: '3 hours ago' });
    expect(snap.comments[0]!.score?.trustScore).toBeTypeOf('number');
    expect(snap.comments[1]!.score).toBeUndefined();
  });

  it('truncates very long comments', () => {
    expect(snap.comments[1]!.content).toHaveLength(5000);
  });

  it('round-trips through the runtime type guard', () => {
    expect(isPageSnapshot(JSON.parse(json))).toBe(true);
    expect(isPageSnapshot({ platform: 'x', comments: [] })).toBe(false);
  });
});
