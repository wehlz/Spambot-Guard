import type { ExtractedData } from '../../types';
import { ownQuery, visibleText } from '../../utils/dom-helpers';
import { subject } from './subject';

/** First path segments on x.com that are never a handle. */
const RESERVED = new Set([
  'i', 'home', 'explore', 'search', 'notifications', 'messages', 'settings',
  'compose', 'hashtag', 'login', 'signup', 'tos', 'privacy',
]);

/** Author header of a post. A second one inside an article starts a quoted post. */
export const AUTHOR_HEADER = '[data-testid="User-Name"]';

/** "/handle" or "https://x.com/handle" → "handle"; status links and reserved paths → null. */
export function xHandle(href: string | null | undefined): string | null {
  if (!href) return null;
  const path = href.replace(/^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com/i, '');
  const segments = path.split(/[?#]/)[0]!.split('/').filter(Boolean);
  if (!path.startsWith('/') || segments.length !== 1) return null;
  const handle = segments[0]!;
  return /^\w{1,15}$/.test(handle) && !RESERVED.has(handle.toLowerCase()) ? handle : null;
}

/**
 * Handle from an author header: the profile link's href, else an "@handle"
 * span. Never the header's combined text ("Name✓@handle·Jan 3, 2025").
 */
function headerHandle(header: Element | null): string | null {
  if (!header) return null;
  for (const link of header.querySelectorAll('a[href]')) {
    const handle = xHandle(link.getAttribute('href'));
    if (handle) return handle;
  }
  for (const span of header.querySelectorAll('span')) {
    const match = visibleText(span)?.match(/^@(\w{1,15})$/);
    if (match) return match[1]!;
  }
  return null;
}

/** The article that IS this status page, not a parent tweet above it in the thread. */
function mainTweet(statusId: string): Element | null {
  for (const article of document.querySelectorAll('article[data-testid="tweet"]')) {
    if (ownQuery(article, `a[href*="/status/${statusId}"]`, AUTHOR_HEADER)) return article;
  }
  return null;
}

export function extractTwitter(): ExtractedData | null {
  const path = location.pathname;
  const status = path.match(/^\/(\w{1,15})\/status\/(\d+)/);
  if (!status) {
    const owner = xHandle(path);
    return owner ? subject('twitter', { username: `@${owner}`, content: null, profileLink: `https://x.com/${owner}` }) : null;
  }

  const tweet = mainTweet(status[2]!);
  const handle =
    headerHandle(tweet && tweet.querySelector(AUTHOR_HEADER)) ??
    (RESERVED.has(status[1]!.toLowerCase()) ? null : status[1]!);
  return subject('twitter', {
    username: handle && `@${handle}`,
    content: tweet && visibleText(ownQuery(tweet, '[data-testid="tweetText"]', AUTHOR_HEADER)),
    timestamp: tweet?.querySelector('time')?.getAttribute('datetime') ?? undefined,
    profileLink: handle ? `https://x.com/${handle}` : undefined,
  });
}
