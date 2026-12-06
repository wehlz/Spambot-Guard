/**
 * Store-compliance guards: the in-product disclosure and the privacy policy
 * must stay present and consistent with the manifest.
 */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import config, { GECKO_SETTINGS } from '../wxt.config';

const popup = readFileSync('src/entrypoints/popup/index.html', 'utf8');
const privacy = readFileSync('PRIVACY.md', 'utf8');
const wxt = readFileSync('wxt.config.ts', 'utf8');

describe('Chrome Web Store disclosure', () => {
  it('popup shows the local-processing note and links the privacy policy', () => {
    expect(popup).toContain(
      'Analyzes visible comments locally on your device. Nothing leaves your browser.',
    );
    expect(popup).toMatch(/href="https:\/\/github\.com\/wehlz\/Spambot-Guard\/blob\/main\/PRIVACY\.md"/);
  });

  it('PRIVACY.md covers what is read, that nothing is sent, and the config fetch', () => {
    for (const phrase of [
      'usernames',
      'comment text',
      'timestamps',
      'destinations of links inside comments',
      "page author's name",
      "main post's text",
      'never stored',
      'raw.githubusercontent.com',
      'without cookies',
      'No analytics, telemetry',
    ]) {
      expect(privacy, phrase).toContain(phrase);
    }
  });

  it('PRIVACY.md carries the Chrome Web Store Limited Use affirmation (2026 User Data Policy)', () => {
    expect(privacy).toContain(
      'Use of information received complies with the Chrome Web Store User Data Policy, including the Limited Use requirements.',
    );
  });

  it('PRIVACY.md documents exactly the API permissions the manifest declares', () => {
    const declared = [...(wxt.match(/^\s*permissions: \[([^\]]*)\]/m)?.[1] ?? '').matchAll(/'([^']+)'/g)].map(
      (m) => m[1]!,
    );
    const documented = [...privacy.matchAll(/^\| `([a-zA-Z]+)` \|/gm)].map((m) => m[1]!);
    expect(documented).toEqual(declared);
  });
});

type Manifest = Record<string, unknown> & {
  browser_specific_settings?: { gecko?: { data_collection_permissions?: { required?: string[] } } };
};

/** Resolve the manifest exactly as WXT does for a target browser. */
async function manifestFor(browser: string, manifestVersion: 2 | 3): Promise<Manifest> {
  const m = config.manifest;
  if (typeof m !== 'function') throw new Error('wxt.config manifest must be the ({ browser }) => form');
  return (await m({ browser, manifestVersion, mode: 'production', command: 'build' })) as Manifest;
}

describe('AMO / Chrome manifest settings', () => {
  it('Firefox declares data_collection_permissions.required = ["none"]', async () => {
    const ff = await manifestFor('firefox', 2);
    expect(ff.browser_specific_settings?.gecko?.data_collection_permissions?.required).toEqual(['none']);
    expect(GECKO_SETTINGS.id).toBe('{ff7b830f-11c0-4016-8ab1-62a582ed44d3}'); // permanent AMO id
    // data_collection_permissions: desktop 140, Android 142. With no gecko_android
    // entry the validator applies this minimum to Android as well, so < 142 warns.
    expect(Number.parseFloat(GECKO_SETTINGS.strict_min_version)).toBeGreaterThanOrEqual(142);
  });

  it('Firefox declares browser_action.default_icon itself (WXT drops it when converting action)', async () => {
    const ff = (await manifestFor('firefox', 2)) as Manifest & { browser_action?: { default_icon?: object }; action?: unknown };
    expect(Object.keys(ff.browser_action?.default_icon ?? {})).toEqual(['16', '32', '48', '128']);
    expect(ff).not.toHaveProperty('action');
  });

  it('Chrome omits browser_specific_settings', async () => {
    expect(await manifestFor('chrome', 3)).not.toHaveProperty('browser_specific_settings');
  });

  it('Firefox is desktop-only until Android is tested (no gecko_android)', async () => {
    const ff = (await manifestFor('firefox', 2)) as Manifest & {
      browser_specific_settings?: { gecko_android?: unknown };
    };
    expect(ff.browser_specific_settings).toHaveProperty('gecko');
    expect(ff.browser_specific_settings).not.toHaveProperty('gecko_android');
  });

  it('no youtu.be access: it only redirects to youtube.com, so a match there does nothing', async () => {
    const chrome = await manifestFor('chrome', 3);
    expect(JSON.stringify(chrome)).not.toContain('youtu.be');
  });

  it('only the manifest icon sizes ship (store-only 512 px art stays in assets/)', () => {
    expect(existsSync('public/icons/icon-512.png')).toBe(false);
    expect(existsSync('assets/icon-512.png')).toBe(true);
  });

  it('store description: ≤ 132 chars (Chrome limit), no unbacked claims, same in package.json', async () => {
    const description = (await manifestFor('chrome', 3)).description as string;
    expect(description.length).toBeLessThanOrEqual(132);
    expect(description).not.toMatch(/misinformation/i);
    expect(JSON.parse(readFileSync('package.json', 'utf8')).description).toBe(description);
  });

  // Checks the actual build output when present (CI builds before packaging).
  const built = (target: string) => `dist/${target}/manifest.json`;
  const read = (target: string) => JSON.parse(readFileSync(built(target), 'utf8')) as Manifest;

  it.skipIf(!existsSync(built('firefox-mv2')))('built Firefox manifest has data_collection_permissions', () => {
    expect(read('firefox-mv2').browser_specific_settings?.gecko?.data_collection_permissions?.required).toEqual([
      'none',
    ]);
  });

  it.skipIf(!existsSync(built('chrome-mv3')))('built Chrome manifest has no browser_specific_settings', () => {
    expect(read('chrome-mv3')).not.toHaveProperty('browser_specific_settings');
  });

  it.skipIf(!existsSync(built('firefox-mv2')))('built Firefox manifest sets the toolbar icon (browser_action.default_icon)', () => {
    const action = (read('firefox-mv2') as { browser_action?: { default_icon?: Record<string, string>; default_popup?: string } })
      .browser_action;
    expect(action?.default_icon).toEqual({
      16: 'icons/icon-16.png',
      32: 'icons/icon-32.png',
      48: 'icons/icon-48.png',
      128: 'icons/icon-128.png',
    });
    expect(action?.default_popup).toBe('popup.html');
  });

  it.skipIf(!existsSync(built('chrome-mv3')))('built Chrome manifest keeps action.default_icon', () => {
    const action = (read('chrome-mv3') as { action?: { default_icon?: Record<string, string> } }).action;
    expect(Object.keys(action?.default_icon ?? {})).toEqual(['16', '32', '48', '128']);
  });
});

describe('AMO sources zip', () => {
  it('includes .nvmrc, which the build instructions name, and leaves out store art and docs', () => {
    expect(config.zip?.includeSources).toContain('.nvmrc');
    for (const excluded of ['eval/**', 'tests/**', 'assets/**', 'docs/**', '.env*']) {
      expect(config.zip?.excludeSources).toContain(excluded);
    }
  });
});

describe('hotfix fetch without a host permission', () => {
  const source = readFileSync('src/utils/remote-config.ts', 'utf8');

  it('neither manifest asks for raw.githubusercontent.com', async () => {
    for (const [browser, mv] of [['chrome', 3], ['firefox', 2]] as const) {
      expect(JSON.stringify(await manifestFor(browser, mv)), browser).not.toContain('githubusercontent');
    }
  });

  it('is a CORS simple request: no credentials, no custom headers (no preflight)', () => {
    expect(source).toContain("credentials: 'omit'");
    expect(source).not.toMatch(/headers\s*:\s*[{n]/); // no `headers: {…}` / `headers: new Headers(…)`
  });

  it('never runs from a content script', () => {
    expect(readFileSync('src/content/config-manager.ts', 'utf8')).toMatch(/canFetchDirect: \(\) =>\s*typeof location !== 'undefined' && \/\^\(chrome\|moz\|safari-web\)-extension:\$\//);
  });
});
