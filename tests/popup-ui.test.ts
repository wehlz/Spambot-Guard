// @vitest-environment happy-dom
/**
 * Popup refresh guardrails: the Appearance setting, the Checked / Flagged
 * figures, colour rules (blue for controls, amber / red for flagged counts
 * only, no green "safe" vouch), AA contrast in both themes, and the
 * Advanced drawer.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const store: Record<string, unknown> = {};
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (key: string) => (key in store ? { [key]: store[key] } : {}),
        set: async (items: Record<string, unknown>) => void Object.assign(store, items),
      },
    },
  },
}));

const { isFlagged } = await import('../src/content/ui/details');
const { suspicionLevelFromTrust } = await import('../src/core');
const { pageMetrics } = await import('../src/entrypoints/popup/metrics');
const { DEFAULT_SETTINGS } = await import('../src/types');
const { loadSettings, mergeSettings, saveSettings, SETTINGS_KEY } = await import('../src/utils/settings');

const html = readFileSync('src/entrypoints/popup/index.html', 'utf8');
const doc = new DOMParser().parseFromString(html, 'text/html');

describe('appearance setting', () => {
  beforeEach(() => {
    for (const key of Object.keys(store)) delete store[key];
  });

  it("defaults to 'auto', including for installs saved before the setting existed", async () => {
    expect(DEFAULT_SETTINGS.appearance).toBe('auto');
    expect(mergeSettings({ enabled: false }).appearance).toBe('auto');
    expect((await loadSettings()).appearance).toBe('auto');
  });

  it('persists in storage.local with the other settings', async () => {
    await saveSettings({ ...DEFAULT_SETTINGS, appearance: 'dark' });
    expect((store[SETTINGS_KEY] as { appearance: string }).appearance).toBe('dark');
    expect((await loadSettings()).appearance).toBe('dark');
  });

  it('offers System / Light / Dark, mapped to auto / light / dark', () => {
    const options = [...doc.querySelectorAll<HTMLInputElement>('input[name="appearance"]')];
    expect(options.map((o) => [o.value, o.parentElement!.textContent!.trim()])).toEqual([
      ['auto', 'System'],
      ['light', 'Light'],
      ['dark', 'Dark'],
    ]);
  });
});

describe('Checked / Flagged figures', () => {
  it('defaults concrete red-scam folding on, behind the frozen-holdout release gate', () => {
    expect(DEFAULT_SETTINGS.collapseScams).toBe(true);
    expect(readFileSync('src/types/index.ts', 'utf8')).toMatch(/Milestone A holdout confirms zero red human false positives/);
  });

  it('Flagged is exactly the isFlagged (< 70) count; Checked is every author', () => {
    // Bucket the way the content script does: by suspicion level from the trust score.
    const scores = [100, 95, 70, 69, 55, 40, 39, 10, 0];
    const stats = { safe: 0, caution: 0, bot: 0 };
    for (const trustScore of scores) {
      const level = suspicionLevelFromTrust(trustScore);
      if (level === 'high') stats.bot += 1;
      else if (level === 'medium') stats.caution += 1;
      else stats.safe += 1;
    }
    const m = pageMetrics(stats);
    expect(m.checked).toBe(scores.length);
    expect(m.flagged).toBe(scores.filter((trustScore) => isFlagged({ trustScore } as never)).length);
    expect(m.flagged).toBe(6);
    expect(m.tone).toBe('danger');
  });

  it('tone: neutral when nothing is flagged, amber for caution only, red once anything is high', () => {
    expect(pageMetrics({ safe: 12, caution: 0, bot: 0 })).toMatchObject({ checked: 12, flagged: 0, tone: 'none' });
    expect(pageMetrics({ safe: 3, caution: 2, bot: 0 }).tone).toBe('caution');
    expect(pageMetrics({ safe: 0, caution: 0, bot: 1 }).tone).toBe('danger');
  });

  it('the popup has no Safe tile and no green anywhere', () => {
    for (const id of ['stat-safe', 'stat-caution', 'stat-bot']) expect(doc.getElementById(id)).toBeNull();
    expect(doc.getElementById('stat-checked')).not.toBeNull();
    expect(doc.getElementById('stat-flagged')).not.toBeNull();
    expect([...doc.querySelectorAll('.figure span')].map((s) => s.textContent)).toEqual(['Accounts checked', 'Flagged']);
    expect(doc.body.textContent).not.toMatch(/\bSafe\b/);
    const hexes = html.match(/#[0-9a-f]{6}\b/gi) ?? [];
    expect(hexes.length).toBeGreaterThan(0);
    for (const hex of hexes) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
      expect(g > r + 30 && g > b + 15, `${hex} reads as green`).toBe(false);
    }
  });

  it('keeps the "silence is normal" reassurance', () => {
    expect(doc.getElementById('stat-reassure')!.textContent).toBe(
      "Most pages show 0 flagged — that's normal. We only flag strong signals.",
    );
  });
});

describe('colour tokens', () => {
  const tokens = new Map<string, [string, string]>();
  for (const [, name, light, dark] of html.matchAll(/--([\w-]+):\s*light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)/gi)) {
    tokens.set(name!, [light!, dark!]);
  }

  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
    return (hi + 0.05) / (lo + 0.05);
  };

  it('uses the agreed neutral palette and one blue accent', () => {
    expect(tokens.get('bg')).toEqual(['#ffffff', '#121316']);
    expect(tokens.get('surface')).toEqual(['#f5f6f8', '#1b1d21']);
    expect(tokens.get('border')).toEqual(['#e5e7eb', '#2b2e35']);
    expect(tokens.get('text')).toEqual(['#111827', '#f3f4f6']);
    expect(tokens.get('muted')).toEqual(['#5c6470', '#9ca3af']);
    expect(tokens.get('accent')).toEqual(['#2c6bed', '#5b8ef4']);
  });

  it.each([
    ['text', 'bg', 4.5],
    ['text', 'surface', 4.5],
    ['muted', 'bg', 4.5],
    ['muted', 'surface', 4.5],
    ['accent', 'bg', 4.5], // links and focus rings sit on the page background
    ['on-accent', 'accent', 4.5], // the active segmented tab
    ['caution', 'surface', 4.5],
    ['danger', 'surface', 4.5],
    ['caution', 'bg', 4.5],
    ['danger', 'bg', 4.5],
    ['track-off', 'surface', 3], // non-text: the off switch must be visible
    ['accent', 'surface', 3],
  ])('%s on %s ≥ %s:1 in light and dark', (fg, bg, min) => {
    const [fgLight, fgDark] = tokens.get(fg)!;
    const [bgLight, bgDark] = tokens.get(bg)!;
    expect(contrast(fgLight, bgLight)).toBeGreaterThanOrEqual(min);
    expect(contrast(fgDark, bgDark)).toBeGreaterThanOrEqual(min);
  });

  it('amber and red only colour flagged counts; blue only controls, links and focus', () => {
    const rules = [...html.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, body]) => [sel!.trim(), body!] as const);
    for (const [selector, body] of rules) {
      if (/var\(--(caution|danger)\)/.test(body)) expect(selector).toMatch(/stat-flagged|breakdown/);
      if (/var\(--accent\)/.test(body) && !selector.startsWith(':root')) {
        expect(selector).toMatch(/^a\b|focus|switch|segmented/);
      }
    }
  });
});

describe('layout', () => {
  it('keeps monthly proof-of-value and reset compact inside the metrics card', () => {
    const monthly = doc.getElementById('monthly-stats')!;
    expect(monthly.closest('.metrics')).not.toBeNull();
    expect(monthly.textContent).toContain('comments checked ·');
    expect(monthly.textContent).toContain('scams flagged ·');
    expect(monthly.textContent).toContain('hidden');
    expect(monthly.querySelector('#monthly-reset')?.textContent).toBe('Reset');
  });

  it('power controls live in a closed Advanced drawer with the version', () => {
    const drawer = doc.querySelector('details#advanced')!;
    expect(drawer).not.toBeNull();
    expect(drawer.hasAttribute('open')).toBe(false);
    expect(drawer.querySelector('summary')!.textContent).toBe('Advanced');
    for (const id of ['snapshot-btn', 'snapshot-copy-btn', 'snapshot-status', 'refresh-btn', 'config-status', 'version']) {
      expect(drawer.querySelector(`#${id}`), id).not.toBeNull();
    }
    for (const id of ['account-choice-status', 'clear-trusted', 'clear-hidden']) expect(drawer.querySelector(`#${id}`), id).not.toBeNull();
  });

  it('settings are explained on screen, not in title tooltips', () => {
    for (const id of ['enabled', 'collapseScams', 'coordinatedDetection', 'showSourceContext']) {
      const input = doc.getElementById(id)!;
      const desc = doc.getElementById(input.getAttribute('aria-describedby')!);
      expect(desc?.textContent?.length, id).toBeGreaterThan(10);
      expect(doc.querySelector(`label[for="${id}"]`), id).not.toBeNull();
    }
  });

  it('support links are quiet text in the footer, not buttons', () => {
    const links = [...doc.querySelectorAll('footer a')].map((a) => a.textContent);
    expect(links).toEqual(['Support the project', 'GitHub']);
    expect(doc.getElementById('buy-coffee')).toBeNull();
  });

  it('no inline scripts or style attributes (extension CSP)', () => {
    expect(doc.querySelectorAll('script:not([src])')).toHaveLength(0);
    expect(doc.querySelectorAll('[style]')).toHaveLength(0);
  });

  it('on-page UI draws no font of its own: it inherits the host site type', () => {
    for (const file of readdirSync('src/content/ui')) {
      expect(readFileSync(`src/content/ui/${file}`, 'utf8'), file).not.toContain('system-ui');
    }
  });
});
