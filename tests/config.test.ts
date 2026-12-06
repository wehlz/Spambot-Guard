// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// config-manager imports wxt/browser for its default deps; every test below
// injects its own deps, so the real browser object is never touched.
vi.mock('wxt/browser', () => ({ browser: {} }));

import { compareVersions, validateRemoteConfig } from '../src/core/config';
import { scanPage, setInlineScanOverrides } from '../src/content/ui/scan';
import {
  BUILT_IN_CONFIG,
  CACHE_KEY,
  ConfigManager,
  FAILURE_KEY,
  RETRY_AFTER_FAILURE_MS,
  type ConfigManagerDeps,
} from '../src/content/config-manager';

const PUBLISHED = JSON.parse(readFileSync('config.json', 'utf8'));
/** A realistic hotfix: one extra rule and one fallback. */
const SAMPLE = {
  version: '7',
  minExtensionVersion: '1.1.0',
  inlineScanRules: {
    reddit: [{ root: 'faceplate-comment', username: 'a.author-link', usernameAttr: 'author', content: '.body' }],
  },
  usernameFallbacks: { youtube: ['#owner-name a'] },
};
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

describe('validateRemoteConfig', () => {
  it('accepts the published config.json and a hotfix', () => {
    expect(validateRemoteConfig(PUBLISHED, { extensionVersion: '1.1.0' })).toMatchObject({ ok: true });
    expect(validateRemoteConfig(SAMPLE, { extensionVersion: '1.1.0' })).toMatchObject({ ok: true });
  });

  it('ships with no rules, so nothing can shadow the built-ins', () => {
    expect(PUBLISHED.inlineScanRules).toEqual({});
    expect(PUBLISHED.usernameFallbacks).toEqual({});
  });

  it('rejects non-objects and a missing version', () => {
    expect(validateRemoteConfig(null).ok).toBe(false);
    expect(validateRemoteConfig([]).ok).toBe(false);
    expect(validateRemoteConfig({ inlineScanRules: {} }).ok).toBe(false);
  });

  it('rejects the whole document when any section is malformed (strict)', () => {
    const bad = clone(SAMPLE) as Record<string, unknown>;
    bad.inlineScanRules = { reddit: [{ root: 42, username: 'a', content: 'b' }] };
    const r = validateRemoteConfig(bad);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toMatch(/inlineScanRules\.reddit\[0\]\.root/);

    const badRule = clone(SAMPLE);
    badRule.inlineScanRules.reddit[0].usernameAttr = 'author" onload="x';
    expect(validateRemoteConfig(badRule).ok).toBe(false);

    const badFallbacks = clone(SAMPLE) as { usernameFallbacks: Record<string, unknown> };
    badFallbacks.usernameFallbacks.youtube = '#owner-name a';
    expect(validateRemoteConfig(badFallbacks).ok).toBe(false);
  });

  it('uses the injected selector check', () => {
    const r = validateRemoteConfig(SAMPLE, { isValidSelector: (sel) => !sel.includes('#owner-name') });
    expect(r.ok).toBe(false);
  });

  it('enforces minExtensionVersion', () => {
    const cfg = { ...clone(SAMPLE), minExtensionVersion: '2.1.0' };
    expect(validateRemoteConfig(cfg, { extensionVersion: '2.0.9' }).ok).toBe(false);
    expect(validateRemoteConfig(cfg, { extensionVersion: '2.1.0' }).ok).toBe(true);
    expect(validateRemoteConfig({ ...cfg, minExtensionVersion: 'latest' }).ok).toBe(false);
  });

  it('strips unknown keys from the sanitized result (forward-compatible)', () => {
    const r = validateRemoteConfig({ ...clone(SAMPLE), futureFeature: { x: 1 }, detectionRules: {} });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.config).not.toHaveProperty('futureFeature');
      expect(r.config).not.toHaveProperty('detectionRules');
    }
  });

  it('compares dotted versions numerically', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareVersions('1.0', '1.0.0')).toBe(0);
    expect(compareVersions('0.9', '1')).toBe(-1);
  });
});

describe('ConfigManager fallback behavior', () => {
  let store: Record<string, unknown>;
  let clock: number;
  let consoleSpies: ReturnType<typeof vi.spyOn>[];

  function deps(over: Partial<ConfigManagerDeps> = {}): ConfigManagerDeps {
    return {
      storage: {
        get: async (k) => ({ [k]: store[k] }),
        set: async (items) => void Object.assign(store, items),
      },
      requestViaBackground: vi.fn(async () => ({ ok: false, error: 'HTTP 404', status: 404 })),
      fetchDirect: vi.fn(async () => {
        throw new Error('should not be called from a content script');
      }),
      canFetchDirect: () => false,
      extensionVersion: () => '1.1.0',
      now: () => clock,
      ...over,
    };
  }

  beforeEach(() => {
    store = {};
    clock = 1_800_000_000_000;
    consoleSpies = (['log', 'info', 'warn', 'error'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );
  });

  afterEach(() => {
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('404 from the remote → built-in rules only, silently, no direct fetch from content', async () => {
    const d = deps();
    const m = new ConfigManager(d);
    await expect(m.getConfig()).resolves.toBe(BUILT_IN_CONFIG);
    expect((await m.getConfigStatus()).source).toBe('built-in');
    expect(d.fetchDirect).not.toHaveBeenCalled();
    expect(store[FAILURE_KEY]).toMatchObject({ at: clock, reason: 'HTTP 404' });
  });

  it('remembers the failure: no refetch on later page loads until the backoff expires', async () => {
    const d = deps();
    await new ConfigManager(d).getConfig();
    await new ConfigManager(d).getConfig(); // next page load
    expect(d.requestViaBackground).toHaveBeenCalledTimes(1);

    clock += RETRY_AFTER_FAILURE_MS + 1;
    await new ConfigManager(d).getConfig();
    expect(d.requestViaBackground).toHaveBeenCalledTimes(2);
  });

  it('concurrent callers on one page share a single resolution', async () => {
    const d = deps();
    const m = new ConfigManager(d);
    await Promise.all([m.getConfig(), m.getConfig(), m.getConfigStatus()]);
    expect(d.requestViaBackground).toHaveBeenCalledTimes(1);
  });

  it('valid remote config is cached and clears the failure marker', async () => {
    store[FAILURE_KEY] = { at: clock - RETRY_AFTER_FAILURE_MS - 1, reason: 'HTTP 404' };
    const d = deps({ requestViaBackground: vi.fn(async () => ({ ok: true, config: SAMPLE })) });
    const m = new ConfigManager(d);
    const cfg = await m.getConfig();
    expect(cfg.version).toBe(SAMPLE.version);
    expect((await m.getConfigStatus()).source).toBe('remote');
    expect(store[FAILURE_KEY]).toBeNull();
    expect((store[CACHE_KEY] as { config: { version: string } }).config.version).toBe(SAMPLE.version);
  });

  it('invalid remote config is rejected; stale valid cache is preferred over fallback', async () => {
    store[CACHE_KEY] = { config: SAMPLE, lastFetched: clock - 48 * 3600_000 };
    const d = deps({
      requestViaBackground: vi.fn(async () => ({ ok: true, config: { version: 'x', inlineScanRules: 'nope' } })),
    });
    const m = new ConfigManager(d);
    expect((await m.getConfig()).version).toBe(SAMPLE.version);
    expect((await m.getConfigStatus()).source).toBe('cache');
  });

  it('a tampered/outdated cache entry is ignored, not trusted', async () => {
    store[CACHE_KEY] = { config: { version: '9', usernameFallbacks: [] }, lastFetched: clock };
    const m = new ConfigManager(deps());
    await expect(m.getConfig()).resolves.toBe(BUILT_IN_CONFIG);
  });

  it('config requiring a newer extension is rejected → fallback', async () => {
    const d = deps({
      requestViaBackground: vi.fn(async () => ({ ok: true, config: { ...SAMPLE, minExtensionVersion: '9.0.0' } })),
    });
    await expect(new ConfigManager(d).getConfig()).resolves.toBe(BUILT_IN_CONFIG);
  });

  it('popup refresh bypasses the backoff', async () => {
    const d = deps();
    const m = new ConfigManager(d);
    await m.getConfig();
    await m.refreshConfig();
    expect(d.requestViaBackground).toHaveBeenCalledTimes(2);
  });

  it('extension pages may fetch directly when no background answers', async () => {
    const d = deps({
      requestViaBackground: vi.fn(async () => undefined),
      canFetchDirect: () => true,
      fetchDirect: vi.fn(async () => SAMPLE),
    });
    const m = new ConfigManager(d);
    expect((await m.getConfig()).version).toBe(SAMPLE.version);
    expect(d.fetchDirect).toHaveBeenCalledOnce();
  });
});

describe('remote rules are a fallback for the built-ins', () => {
  afterEach(() => {
    setInlineScanOverrides();
    document.body.innerHTML = '';
  });

  const OLD_REDDIT = '<div class="comment"><a class="author">bob</a><div class="usertext-body"><div class="md">hi</div></div></div>';

  it('a hotfix rule is used when the built-ins find nothing', () => {
    document.body.innerHTML = '<faceplate-comment author="alice"><div class="body">hello</div></faceplate-comment>';
    setInlineScanOverrides(SAMPLE.inlineScanRules.reddit);
    expect(scanPage('reddit').map((e) => e.data.username)).toEqual(['alice']);
  });

  it('a hotfix rule that matches nothing never disables the built-ins', () => {
    document.body.innerHTML = OLD_REDDIT;
    setInlineScanOverrides([{ root: '.nope', username: 'a', content: 'p' }]);
    expect(scanPage('reddit').map((e) => e.data.username)).toEqual(['bob']);
  });
});
