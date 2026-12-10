import type { SupportedPlatform } from '../types';

/** Registrable domains per platform (subdomains match too). */
export const PLATFORM_HOSTS: Record<Exclude<SupportedPlatform, 'unknown'>, string[]> = {
  youtube: ['youtube.com', 'youtu.be'],
  reddit: ['reddit.com'],
  twitter: ['twitter.com', 'x.com'],
  tiktok: ['tiktok.com'],
  steam: ['steamcommunity.com', 'steampowered.com'],
};

/**
 * True when the URL's hostname is one of `hosts` or a subdomain of one.
 * Substring checks would match paths and lookalikes (netflix.com → "x.com").
 */
export function matchesHost(url: string, hosts: readonly string[]): boolean {
  let hostname: string;
  try {
    hostname = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return hosts.some((host) => hostname === host || hostname.endsWith(`.${host}`));
}

export function getPlatform(url: string): SupportedPlatform {
  for (const [platform, hosts] of Object.entries(PLATFORM_HOSTS)) {
    if (matchesHost(url, hosts)) return platform as SupportedPlatform;
  }
  return 'unknown';
}

/**
 * YouTube page containers by route. ytd-page-manager keeps pages you left
 * (the watch page, Shorts, a channel) in the DOM, hidden, so a later page
 * must never read their comments.
 */
const YOUTUBE_PAGES = { watch: 'ytd-watch-flexy', shorts: 'ytd-shorts', browse: 'ytd-browse' } as const;

function youtubeRoute(path: string): keyof typeof YOUTUBE_PAGES {
  if (path === '/watch') return 'watch';
  if (path.startsWith('/shorts/')) return 'shorts';
  return 'browse';
}

/**
 * True when `el` belongs to a page the user is not looking at: inside a
 * `[hidden]` container, or (YouTube) inside a cached page of another route.
 */
export function isStaleNode(el: Element, platform: string, path = location.pathname): boolean {
  if (el.closest('[hidden]')) return true;
  if (platform !== 'youtube') return false;
  const route = youtubeRoute(path);
  const others = Object.entries(YOUTUBE_PAGES)
    .filter(([name]) => name !== route)
    .map(([, tag]) => tag)
    .join(', ');
  return el.closest(others) !== null;
}

/** Everything Spambot Guard injects into host pages. */
export const INJECTED_SELECTOR =
  '[data-spambot-guard-inline], sg-badge, sg-collapsed, sg-protection, sg-copy-notice, #spambot-guard-badge, #spambot-guard-tooltip';

/**
 * Trimmed text of `element` without anything we injected, so a rescan never
 * reads our own "✓" or score back in as part of a username or comment.
 */
export function visibleText(element: Element | null | undefined): string | null {
  if (!element || element.matches(INJECTED_SELECTOR)) return null;
  if (!element.querySelector(INJECTED_SELECTOR)) return element.textContent?.trim() || null;
  const clone = element.cloneNode(true) as Element;
  clone.querySelectorAll(INJECTED_SELECTOR).forEach((node) => node.remove());
  return clone.textContent?.trim() || null;
}

/**
 * First element matching any of `selectors`, in order. Remote selectors are
 * validated before use, but one bad string must not stop the rest.
 */
export function first(selectors: readonly string[], root: ParentNode = document): Element | null {
  for (const selector of selectors) {
    try {
      const el = root.querySelector(selector);
      if (el) return el;
    } catch {
      // invalid selector: try the next one
    }
  }
  return null;
}

/**
 * First `selector` match in `root` before its second `authorHeader`: what
 * follows that header is a quoted post by another author.
 */
export function ownQuery(root: Element, selector: string, authorHeader?: string): Element | null {
  const el = first([selector], root);
  if (!el || !authorHeader) return el;
  try {
    const quoted = root.querySelectorAll(authorHeader)[1];
    return quoted && !(el.compareDocumentPosition(quoted) & Node.DOCUMENT_POSITION_FOLLOWING) ? null : el;
  } catch {
    return el;
  }
}

/** Absolute href of `el` or the link wrapping / inside it. */
export function hrefOf(el: Element | null): string | undefined {
  const a = el?.closest('a[href]') ?? el?.querySelector('a[href]');
  return a instanceof HTMLAnchorElement ? a.href : undefined;
}

/**
 * Trailing debounce that still fires at least every `maxWait` ms, so a page
 * that never stops mutating (live chat, autoplaying feeds) is still scanned.
 */
export function debounce(fn: () => void, wait: number, maxWait: number): (() => void) & { cancel(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let since = 0;
  const run = () => {
    since = 0;
    fn();
  };
  const debounced = () => {
    const now = Date.now();
    since ||= now;
    clearTimeout(timer);
    timer = setTimeout(run, Math.max(0, Math.min(wait, since + maxWait - now)));
  };
  debounced.cancel = () => {
    clearTimeout(timer);
    since = 0;
  };
  return debounced;
}
