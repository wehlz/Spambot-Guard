// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { DETAILS_CSS, headline, reasonChips, renderDetails } from '../src/content/ui/details';
import { createHost } from '../src/content/ui/shadow';
import { removeSummary, renderSummary, SUMMARY_ID } from '../src/content/ui/summary';
import { classifyBackground, currentTheme, fontNear, refreshTheme, resolveTheme, setThemePreference, THEME_CSS } from '../src/content/ui/theme';
import { hideTooltip, showTooltip, TOOLTIP_ID } from '../src/content/ui/tooltip';
import { COORDINATION_SIGNALS, FINANCE_DESTINATION_FLAG, runDetection, SCAM_FAMILY_FLAGS } from '../src/core';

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

describe('font of hosts attached to <body>', () => {
  // X sets its font on text elements only: <body> and every container above
  // the text are the browser's default serif.
  const xComment = () => {
    document.body.innerHTML =
      '<article data-spambot-guard-scanned="c1"><div><div><span style="font-family: Chirp, sans-serif">Name</span></div>' +
      '<sg-badge data-spambot-guard-inline></sg-badge></div></article>';
    return document.querySelector<HTMLElement>('sg-badge')!;
  };

  it('fontNear finds the font the comment text uses, not the bare container font', () => {
    expect(fontNear(xComment())).toContain('Chirp');
    expect(fontNear(null)).toBe('');
  });

  it('the tooltip takes the comment font', () => {
    const badge = xComment();
    showTooltip(badge, document.createDocumentFragment());
    expect(document.getElementById(TOOLTIP_ID)!.style.fontFamily).toContain('Chirp');
    hideTooltip();
  });

  it('the page pill takes the comment font', () => {
    xComment();
    renderSummary({ targets: [], flagged: 1, authors: 1, subject: null, showSourceContext: true });
    expect(document.getElementById(SUMMARY_ID)!.style.fontFamily).toContain('Chirp');
    removeSummary();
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

  it('every coordination and scam-family flag has a specific chip, never the generic fallback', () => {
    for (const flag of [...COORDINATION_SIGNALS.map((s) => s.flag), ...SCAM_FAMILY_FLAGS, FINANCE_DESTINATION_FLAG]) {
      expect(reasonChips([flag]), flag).not.toContain('Bot-like account');
    }
    expect(reasonChips(['Cross-account vouching handoff chain'])).toEqual(['Bot swarm']);
    expect(reasonChips(['Repeated-advisor testimonial ring'])).toEqual(['Crypto / money scam']);
    expect(reasonChips([`${FINANCE_DESTINATION_FLAG} (2 destinations)`])).toEqual(['Crypto / money scam']);
  });

  it('an unflagged account with minor signals wears no category chip', () => {
    // Live r/wallstreetbets case: digits in a handle, grey 80, labelled "Bot-like account".
    const r = runDetection({ username: 'StockPlay1888', content: "This is the dumbest idea I've ever seen.", platform: 'reddit', url: 'x' });
    expect(r.trustScore).toBeGreaterThanOrEqual(70);
    expect(r.flags.length).toBeGreaterThan(0);
    const minor = document.createElement('div');
    minor.append(renderDetails(r, { showSourceContext: true }));
    expect(minor.querySelector('.chips')).toBeNull();
    expect(minor.textContent).not.toContain('Bot-like account');
    expect(minor.textContent).toContain('Minor signals only');

    const flagged = document.createElement('div');
    flagged.append(renderDetails({ ...r, trustScore: 55, suspicionLevel: 'medium' }, { showSourceContext: true }));
    expect(flagged.querySelector('.chips')?.textContent).toBe('Bot-like account');
  });

  it('headline: "Likely scam" only with a scam-family flag on a flagged account', () => {
    const r = runDetection({ username: 'promo4821', content: 'DM me for the free money method, click here', platform: 'twitter', url: 'x' });
    expect(headline(r, r.flags)).not.toBe('Likely scam');
    expect(headline({ ...r, trustScore: 30, suspicionLevel: 'high' }, ['Contact handoff (telegram)'])).toBe('Likely scam');
    expect(headline({ ...r, trustScore: 80, suspicionLevel: 'low' }, ['Contact handoff (telegram)'])).toBe('Minor signals only');
  });
});
