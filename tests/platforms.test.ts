import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import config from '../wxt.config';
import { PLATFORMS, PLATFORM_IDS } from '../src/platforms';
import { getPlatform } from '../src/utils/dom-helpers';

describe('typed platform registry', () => {
  it('owns every supported platform and its user-facing name', () => {
    expect(PLATFORM_IDS).toEqual(['youtube', 'reddit', 'twitter', 'tiktok', 'steam']);
    expect(PLATFORM_IDS.map((id) => PLATFORMS[id].displayName)).toEqual(['YouTube', 'Reddit', 'X', 'TikTok', 'Steam']);
    for (const platform of PLATFORM_IDS) {
      const definition = PLATFORMS[platform];
      expect(definition.hosts.length).toBeGreaterThan(0);
      expect(definition.hostPermissions.length).toBeGreaterThan(0);
      expect(definition.commentsArea).not.toBe('');
      expect(definition.commentRules.length).toBeGreaterThan(0);
    }
  });

  it('drives URL routing without substring/lookalike matches', () => {
    expect(getPlatform('https://www.youtube.com/watch?v=x')).toBe('youtube');
    expect(getPlatform('https://old.reddit.com/r/test/')).toBe('reddit');
    expect(getPlatform('https://x.com/user/status/1')).toBe('twitter');
    expect(getPlatform('https://netflix.com/watch/x.com')).toBe('unknown');
  });

  it('drives manifest host permissions in the frozen order', async () => {
    if (typeof config.manifest !== 'function') throw new Error('manifest config must be a function');
    const manifest = await config.manifest({ browser: 'chrome', manifestVersion: 3, mode: 'production', command: 'build' });
    expect(manifest.host_permissions).toEqual(PLATFORM_IDS.flatMap((id) => PLATFORMS[id].hostPermissions));
  });

  it('replaces the old per-site config tables', () => {
    for (const file of [
      'src/content/comments-area.ts',
      'src/content/ui/scan.ts',
      'src/entrypoints/popup/main.ts',
      'src/utils/dom-helpers.ts',
    ]) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/SITE_NAMES|PLATFORM_HOSTS|COMMENT_SCAN_RULES|USERNAME_FALLBACKS|COMMENTS_AREA/);
    }
  });
});
