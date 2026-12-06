/**
 * Host-page theme (light / dark / dim) for everything we draw. Read from the
 * page's own background, so X's Lights Out and Dim, YouTube's dark mode and
 * Reddit's theme toggle all match; set as `data-theme` on our hosts only.
 * The popup's Appearance setting can force light or dark instead.
 * Type comes from the host page (font-family inherits through the shadow
 * root), so badges read like part of the site. Every token pair is WCAG AA
 * (4.5:1) at 11px+.
 */
import type { ExtensionSettings } from '../../types';
import { INJECTED_SELECTOR } from '../../utils/dom-helpers';

export type Theme = 'light' | 'dark' | 'dim';
export type ThemePreference = ExtensionSettings['appearance'];

export const THEME_CSS = `
  :host {
    font-family: inherit; color-scheme: light;
    --sg-surface: #ffffff; --sg-subtle: #f2f4f7; --sg-border: #e4e7ec;
    --sg-text: #101828; --sg-muted: #475467; --sg-accent: #1d4ed8;
    --sg-shadow: 0 4px 12px rgba(16, 24, 40, .08);
    --sg-high-bg: #fee4e2; --sg-high-fg: #b42318; --sg-med-bg: #fef0c7; --sg-med-fg: #93370d;
    --sg-neutral-fg: #475467; --sg-neutral-border: #d0d5dd; --sg-hover: brightness(.95);
  }
  :host([data-theme="dark"]), :host([data-theme="dim"]) {
    color-scheme: dark;
    --sg-surface: #18181b; --sg-subtle: #27272a; --sg-border: rgba(255, 255, 255, .12);
    --sg-text: #f4f4f5; --sg-muted: #a1a1aa; --sg-accent: #93c5fd;
    --sg-shadow: 0 4px 12px rgba(0, 0, 0, .32);
    --sg-high-bg: #3b1412; --sg-high-fg: #fda29b; --sg-med-bg: #3a2a06; --sg-med-fg: #fec84b;
    --sg-neutral-fg: #98a2b3; --sg-neutral-border: rgba(255, 255, 255, .2); --sg-hover: brightness(1.25);
  }
  :host([data-theme="dim"]) {
    --sg-surface: #1e2732; --sg-subtle: #1e2732; --sg-text: #f7f9f9; --sg-muted: #8b98a5; --sg-neutral-fg: #8b98a5;
  }
  svg { display: block; flex: none; }
  @media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
`;

let theme: Theme = 'light';
let preference: ThemePreference = 'auto';

export const currentTheme = (): Theme => theme;

const linear = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** Dark blue-grey (X Dim, Steam) is "dim"; near-black is "dark". */
export function classifyBackground(r: number, g: number, b: number): Theme {
  const luminance = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  if (luminance > 0.4) return 'light';
  return luminance >= 0.01 && b > r + 10 ? 'dim' : 'dark';
}

/** The first opaque background of <html> / <body>, else the OS preference. */
export function detectTheme(): Theme {
  for (const el of [document.documentElement, document.body]) {
    if (!el) continue;
    const rgba = getComputedStyle(el).backgroundColor.match(/[\d.]+/g)?.map(Number);
    if (rgba && rgba.length >= 3 && (rgba[3] ?? 1) > 0.5) return classifyBackground(rgba[0]!, rgba[1]!, rgba[2]!);
  }
  return globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** An explicit Light / Dark wins; 'auto' (anything else) follows the host page. */
export function resolveTheme(pref: unknown, detect: () => Theme = detectTheme): Theme {
  return pref === 'light' || pref === 'dark' ? pref : detect();
}

/** The popup's Appearance setting; repaints our hosts if the result changed. */
export function setThemePreference(pref: unknown): void {
  preference = pref === 'light' || pref === 'dark' ? pref : 'auto';
  refreshTheme();
}

/** Re-read the page theme; repaint our hosts only when it changed. */
export function refreshTheme(): void {
  const next = resolveTheme(preference);
  if (next === theme) return;
  theme = next;
  document.querySelectorAll(INJECTED_SELECTOR).forEach((host) => host.setAttribute('data-theme', theme));
}

let watching = false;

/** Follow theme toggles: attribute changes on <html>/<body> and the OS setting. */
export function watchTheme(): void {
  refreshTheme();
  if (watching) return;
  watching = true;
  const observer = new MutationObserver(refreshTheme);
  const attributeFilter = ['class', 'style', 'dark', 'theme', 'data-theme', 'data-color-mode'];
  for (const el of [document.documentElement, document.body]) if (el) observer.observe(el, { attributes: true, attributeFilter });
  globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', refreshTheme);
}
