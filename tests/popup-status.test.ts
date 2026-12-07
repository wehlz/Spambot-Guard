// @vitest-environment happy-dom
/**
 * Popup status when the active tab's content script doesn't answer. A
 * supported site that was already open when the extension was installed
 * gets no content script until it is reloaded (Chrome / Edge), so the
 * visible status asks for a reload; any other tab keeps "Not active".
 */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = {
  tab: undefined as { id?: number; url?: string } | undefined,
  queries: 0,
};

vi.mock('wxt/browser', () => ({
  browser: {
    storage: { local: { get: async () => ({}), set: async () => {} } },
    runtime: {
      getManifest: () => ({ version: '0.0.0-test' }),
      sendMessage: async () => {
        throw new Error('no background');
      },
    },
    tabs: {
      query: async () => {
        env.queries += 1;
        return env.tab ? [env.tab] : [];
      },
      // No content script in the tab: Chrome rejects with "Receiving end does not exist".
      sendMessage: async () => {
        throw new Error('Could not establish connection. Receiving end does not exist.');
      },
    },
  },
}));

const html = readFileSync('src/entrypoints/popup/index.html', 'utf8');
const parsed = new DOMParser().parseFromString(html, 'text/html');
// The module script is main.ts itself, imported below.
parsed.querySelectorAll('script').forEach((script) => script.remove());
const body = parsed.body.innerHTML;

/** Open the popup and wait until it has asked the tab (stats + snapshot) and settled. */
async function openPopup(tab: { id?: number; url?: string } | undefined) {
  env.tab = tab;
  env.queries = 0;
  document.body.innerHTML = body;
  vi.resetModules();
  await import('../src/entrypoints/popup/main');
  await vi.waitFor(() => expect(env.queries).toBeGreaterThanOrEqual(2));
  await new Promise((resolve) => setTimeout(resolve, 0));
  const visible = (id: string) => {
    const el = document.getElementById(id)!;
    return !el.hidden && !el.closest('details:not([open])');
  };
  return {
    status: document.getElementById('site-status')!.textContent,
    idle: document.getElementById('stat-idle')!.textContent,
    idleVisible: visible('stat-idle'),
    statusVisible: visible('site-status'),
    figuresVisible: visible('figures'),
  };
}

describe('popup status when the tab has no content script', () => {
  beforeEach(() => {
    env.tab = undefined;
  });

  it.each([
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://www.reddit.com/r/test/comments/abc/post/',
    'https://x.com/someone/status/1',
    'https://www.tiktok.com/@someone/video/1',
    'https://steamcommunity.com/sharedfiles/filedetails/?id=1',
  ])('a supported tab opened before install asks for a reload, in the visible status (%s)', async (url) => {
    const popup = await openPopup({ id: 7, url });
    expect(popup.status).toBe('Reload this tab to start scanning');
    expect(popup.idle).toBe('Tabs opened before Spambot Guard was installed need one refresh.');
    expect(popup.statusVisible).toBe(true);
    expect(popup.idleVisible).toBe(true);
    expect(popup.figuresVisible).toBe(false);
    expect(popup.status).not.toContain('Not active');
  });

  it.each([
    ['no url (chrome://, about:, or a site without host permission)', { id: 7 }],
    ['an unsupported site', { id: 7, url: 'https://example.com/' }],
    ['a lookalike host', { id: 7, url: 'https://netflix.com/watch' }],
    ['no active tab', undefined],
  ])('%s keeps "Not active on this page"', async (_label, tab) => {
    const popup = await openPopup(tab);
    expect(popup.status).toBe('Not active on this page');
    expect(popup.idle).toBe('Open a comment thread on YouTube, Reddit, X, TikTok or Steam to see results here.');
    expect(popup.idleVisible).toBe(true);
  });
});
