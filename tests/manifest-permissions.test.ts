/**
 * Raw manifest field lock from v1.1.5 (tag commit 28cd4c8). Comparing the
 * serialized array bytes catches additions, removals, reordering and WXT's
 * MV3 host_permissions → MV2 permissions conversion.
 */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const V115 = {
  'chrome-mv3': {
    permissions: '["storage"]',
    host_permissions: '["*://*.youtube.com/*","*://*.reddit.com/*","*://*.twitter.com/*","*://*.x.com/*","*://*.tiktok.com/*","*://*.steamcommunity.com/*","*://*.steampowered.com/*"]',
  },
  'firefox-mv2': {
    permissions: '["storage","*://*.youtube.com/*","*://*.reddit.com/*","*://*.twitter.com/*","*://*.x.com/*","*://*.tiktok.com/*","*://*.steamcommunity.com/*","*://*.steampowered.com/*"]',
    host_permissions: null,
  },
} as const;

function arrayField(raw: string, field: 'permissions' | 'host_permissions'): string | null {
  return raw.match(new RegExp(`"${field}":(\\[[^\\]]*\\])`))?.[1] ?? null;
}

describe('built manifest permission surface matches v1.1.5 byte-for-byte', () => {
  for (const target of Object.keys(V115) as Array<keyof typeof V115>) {
    const file = `dist/${target}/manifest.json`;
    it.skipIf(!existsSync(file))(`${target} permission fields are locked`, () => {
      const raw = readFileSync(file, 'utf8');
      expect(arrayField(raw, 'permissions')).toBe(V115[target].permissions);
      expect(arrayField(raw, 'host_permissions')).toBe(V115[target].host_permissions);
    });
  }
});
