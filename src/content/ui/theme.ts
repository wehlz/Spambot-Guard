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

const rgbaOf = (color: string): number[] | null => {
  const rgba = color.match(/[\d.]+/g)?.map(Number);
  return rgba && rgba.length >= 3 ? rgba : null;
};

/** The theme of `el`'s own opaque background, else null. */
function ownBackground(el: Element): Theme | null {
  const rgba = rgbaOf(getComputedStyle(el).backgroundColor);
  return rgba && (rgba[3] ?? 1) > 0.5 ? classifyBackground(rgba[0]!, rgba[1]!, rgba[2]!) : null;
}

/** The first opaque background from `el` up to <html>, else null. */
export function backgroundThemeOf(el: Element | null): Theme | null {
  for (let node = el; node; node = node.parentElement) {
    const found = ownBackground(node);
    if (found) return found;
  }
  return null;
}

/**
 * The page theme. <html> / <body> first; apps that paint their background
 * further in (new Reddit) are read from the middle of the viewport, then
 * from the text colour (light text means a dark page); the OS preference last.
 */
export function detectTheme(): Theme {
  for (const el of [document.documentElement, document.body]) {
    const found = el && ownBackground(el);
    if (found) return found;
  }
  const probe = document.elementFromPoint?.(innerWidth / 2, innerHeight / 2);
  const inner = probe && !probe.closest(INJECTED_SELECTOR) ? backgroundThemeOf(probe) : null;
  if (inner) return inner;
  const text = document.body && rgbaOf(getComputedStyle(document.body).color);
  if (text && (text[3] ?? 1) > 0.5) {
    const luminance = 0.2126 * linear(text[0]!) + 0.7152 * linear(text[1]!) + 0.0722 * linear(text[2]!);
    if (luminance > 0.5) return 'dark';
  }
  return globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/**
 * The theme right where `el` sits (a badge inside a dark comment card on an
 * otherwise light page, or the reverse). A forced Light / Dark still wins.
 */
export function themeAt(el: Element): Theme {
  if (preference === 'light' || preference === 'dark') return preference;
  return backgroundThemeOf(el) ?? theme;
}

/** How many elements `fontNear` looks through before giving up. */
const FONT_SEARCH_LIMIT = 200;

const hasOwnText = (el: Element): boolean =>
  [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && !!n.textContent?.trim());

/**
 * The font the page actually shows near `el`, for the hosts we attach to
 * <body> (tooltip, page pill). X sets its font on text elements only, so
 * <body> alone, and every container above the text, is the browser's
 * default serif. Falls back to `el`'s own font.
 */
export function fontNear(el: Element | null): string {
  if (!el) return '';
  const own = getComputedStyle(el).fontFamily;
  const body = document.body ? getComputedStyle(document.body).fontFamily : '';
  if (own && own !== body) return own;
  const scope = el.closest('[data-spambot-guard-scanned]') ?? el.parentElement;
  let seen = 0;
  for (const node of scope?.querySelectorAll('*') ?? []) {
    if (++seen > FONT_SEARCH_LIMIT) break;
    if (node.closest(INJECTED_SELECTOR) || !hasOwnText(node)) continue;
    const font = getComputedStyle(node).fontFamily;
    if (font && font !== body) return font;
  }
  return own;
}

/** Give a <body>-attached host the page's own font (see `fontNear`). */
export function adoptFont(host: HTMLElement, near: Element | null): void {
  const font = fontNear(near);
  if (font) host.style.fontFamily = font;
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
