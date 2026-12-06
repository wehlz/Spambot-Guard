// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { DETAILS_CSS, headline, reasonChips } from '../src/content/ui/details';
import { createHost } from '../src/content/ui/shadow';
import { classifyBackground, currentTheme, refreshTheme, resolveTheme, setThemePreference, THEME_CSS } from '../src/content/ui/theme';
import { runDetection } from '../src/core';

afterEach(() => {
  document.documentElement.removeAttribute('style');
  document.body.innerHTML = '';
});

describe('host theme', () => {
  it.each([
    ['X Default / YouTube light', [255, 255, 255], 'light'],
    ['X Lights Out', [0, 0, 0], 'dark'],
    ['YouTube dark', [15, 15, 15], 'dark'],
    ['Reddit dark', [14, 17, 19], 'dark'],
    ['X Dim', [21, 32, 43], 'dim'],
    ['Steam', [27, 40, 56], 'dim'],
  ] as const)('%s → %s', (_, [r, g, b], theme) => {
    expect(classifyBackground(r, g, b)).toBe(theme);
  });

  it('a theme switch on the page repaints our hosts', () => {
    const { host } = createHost('sg-badge', '');
    document.body.append(host);
    document.documentElement.style.backgroundColor = 'rgb(21, 32, 43)';
    refreshTheme();
    expect(currentTheme()).toBe('dim');
    expect(host.getAttribute('data-theme')).toBe('dim');
    document.documentElement.style.backgroundColor = 'rgb(255, 255, 255)';
    refreshTheme();
    expect(host.getAttribute('data-theme')).toBe('light');
  });
});

describe('appearance preference', () => {
  afterEach(() => setThemePreference('auto'));

  it("'auto' follows the host page (light / dark / dim); 'light' and 'dark' override it", () => {
    for (const page of ['light', 'dark', 'dim'] as const) {
      expect(resolveTheme('auto', () => page)).toBe(page);
      expect(resolveTheme('light', () => page)).toBe('light');
      expect(resolveTheme('dark', () => page)).toBe('dark');
    }
    // Missing or unknown values (older installs, bad storage) behave like 'auto'.
    expect(resolveTheme(undefined, () => 'dim')).toBe('dim');
    expect(resolveTheme('sepia', () => 'light')).toBe('light');
  });

  it('a forced theme repaints our hosts and survives page theme changes; auto hands back to the page', () => {
    const { host } = createHost('sg-badge', '');
    document.body.append(host);
    document.documentElement.style.backgroundColor = 'rgb(255, 255, 255)';
    setThemePreference('dark');
    expect(host.getAttribute('data-theme')).toBe('dark');
    document.documentElement.style.backgroundColor = 'rgb(21, 32, 43)';
    refreshTheme();
    expect(host.getAttribute('data-theme')).toBe('dark');
    setThemePreference('auto');
    expect(host.getAttribute('data-theme')).toBe('dim');
    setThemePreference('light');
    expect(host.getAttribute('data-theme')).toBe('light');
  });

  it('on-page styles inherit the host font and draw no font, @import or url() of their own', () => {
    expect(THEME_CSS).toContain('font-family: inherit');
    for (const css of [THEME_CSS, DETAILS_CSS]) {
      expect(css).not.toMatch(/system-ui|@import|url\(|@font-face/);
    }
  });
});

describe('reason chips', () => {
  it('map flag prefixes to plain categories, most severe first', () => {
    expect(reasonChips(['Generic username pattern', 'Contact handoff (telegram)', 'Lookalike domain (paypa1.com)'])).toEqual([
      'Scam link',
      'Off-platform contact',
      'Bot-like account',
    ]);
    expect(reasonChips(['Coordinated domain push (multiple accounts linking same site)'])).toEqual(['Scam link']);
    expect(reasonChips(['Reply swarm detected', 'Coordinated manipulative / shock framing'])).toEqual(['Bot swarm']);
    expect(reasonChips(['Wallet drainer or airdrop phishing', 'Creator impersonation'])).toEqual(['Crypto / money scam', 'Impersonator']);
  });

  it('headline: "Likely scam" only with a scam-family flag on a flagged account', () => {
    const r = runDetection({ username: 'promo4821', content: 'DM me for the free money method, click here', platform: 'twitter', url: 'x' });
    expect(headline(r, r.flags)).not.toBe('Likely scam');
    expect(headline({ ...r, trustScore: 30, suspicionLevel: 'high' }, ['Contact handoff (telegram)'])).toBe('Likely scam');
    expect(headline({ ...r, trustScore: 80, suspicionLevel: 'low' }, ['Contact handoff (telegram)'])).toBe('Minor signals only');
  });
});
