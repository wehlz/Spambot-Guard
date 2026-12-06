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
  ])('%s is ignored', (path) => {
    // `git check-ignore` exits 0 (and prints the path) only when it is ignored.
    expect(git('check-ignore', '--no-index', path).trim()).toBe(path);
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
