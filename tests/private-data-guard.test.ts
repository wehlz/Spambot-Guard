/**
 * Real comments and usernames must never reach the public repo or the store
 * packages. Everything the real-data toolkit writes lives under
 * eval/datasets/private/, which must stay git-ignored and out of the AMO
 * sources zip; committed datasets must be synthetic.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import config from '../wxt.config';
import { isPageSnapshot } from '../src/core';

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' });
const inGitRepo = (() => {
  try {
    return git('rev-parse', '--is-inside-work-tree').trim() === 'true';
  } catch {
    return false;
  }
})();

describe.skipIf(!inGitRepo)('eval/datasets/private stays out of git', () => {
  it.each([
    'eval/datasets/private/.salt',
    'eval/datasets/private/raw/spambot-guard-youtube-2026-12-06.json',
    'eval/datasets/private/raw/nested/any.json',
    'eval/datasets/private/pool.jsonl',
    'eval/datasets/private/queue.jsonl',
    'eval/datasets/private/labeled-2026.jsonl',
    'eval/datasets/private/splits/train.jsonl',
    'eval/datasets/private/splits/holdout.jsonl',
    'eval/datasets/private/splits/manifest.json',
    'eval/datasets/private/results/holdout/latest.json',
    'eval/datasets/private/raw/youtube/youtube-dQw4w9WgXcQ-2026-12-06.json',
    'eval/datasets/private/raw/steam/steam-440-2026-12-06.json',
    'eval/datasets/private/youtube-urls.txt',
    'eval/datasets/private/steam-apps.txt',
    'eval/datasets/private/reddit-posts.txt',
    'eval/datasets/private/raw/reddit/reddit-1yc788s-2026-12-06.json',
    'eval/datasets/private/ytdlp-cache/abcdefghijk.info.json',
    'eval/datasets/private/gold-reserve.json',
    'eval/datasets/private/prelabels.jsonl',
    'eval/datasets/private/audit-queue.jsonl',
    'eval/datasets/private/prelabel-batches/batch-0001.prompt.md',
    'eval/datasets/private/prelabel-batches/batch-0001.output.jsonl',
  ])('%s is ignored', (path) => {
    // `git check-ignore` exits 0 (and prints the path) only when it is ignored.
    expect(git('check-ignore', '--no-index', path).trim()).toBe(path);
  });

  it.each(['.env', '.env.local'])('API keys in %s can never be committed', (path) => {
    expect(git('check-ignore', '--no-index', path).trim()).toBe(path);
    expect(git('ls-files', path).trim()).toBe('');
  });

  it('no tracked file contains a Google API key', () => {
    // `git grep` exits 1 when nothing matches. Pattern assembled so this file never matches itself.
    const pattern = ['AI', 'za[0-9A-Za-z_-]{35}'].join('');
    let hits = '';
    try {
      hits = git('grep', '-lE', pattern);
    } catch (e) {
      if ((e as { status?: number }).status !== 1) throw e;
    }
    expect(hits.trim()).toBe('');
  });

  it('only the .gitkeep placeholder is tracked under private/', () => {
    expect(git('ls-files', 'eval/datasets/private').trim().split('\n')).toEqual(['eval/datasets/private/.gitkeep']);
  });

  it('every committed dataset record is synthetic (no scraped comments)', () => {
    const files = git('ls-files', 'eval/datasets').trim().split('\n').filter((f) => f.endsWith('.jsonl'));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const records = readFileSync(file, 'utf8')
        .split('\n')
        .filter((l) => l.trim() && !l.trimStart().startsWith('//'))
        .map((l) => JSON.parse(l) as { source?: string; authorHash?: string });
      for (const r of records) {
        expect(r.source, `${file}: non-synthetic record`).toMatch(/^synthetic/);
        expect(r, `${file}: toolkit record committed`).not.toHaveProperty('authorHash');
      }
    }
  });

  it('no committed JSON file is a page snapshot', () => {
    const files = git('ls-files').trim().split('\n').filter((f) => f.endsWith('.json') && !f.endsWith('package-lock.json'));
    for (const file of files) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(readFileSync(file, 'utf8'));
      } catch {
        continue; // tsconfig with comments etc.
      }
      expect(isPageSnapshot(parsed), file).toBe(false);
    }
  });
});

describe('store packages never include eval data', () => {
  it('the AMO sources zip excludes eval/', () => {
    expect(config.zip?.excludeSources).toContain('eval/**');
  });
});
