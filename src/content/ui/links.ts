import type { PageLink } from '../../types';
import { visibleText } from '../../utils/dom-helpers';

/** Redirectors that carry the real destination in a query parameter. */
const WRAPPERS: Array<{ host: RegExp; path: RegExp; params: string[] }> = [
  { host: /(^|\.)youtube\.com$/, path: /^\/redirect/, params: ['q'] },
  { host: /(^|\.)steamcommunity\.com$/, path: /^\/linkfilter/, params: ['url', 'u'] },
  { host: /^out\.reddit\.com$/, path: /^\//, params: ['url'] },
  { host: /(^|\.)google\.[a-z.]+$/, path: /^\/url/, params: ['q', 'url'] },
  { host: /^l\.facebook\.com$/, path: /^\/l\.php/, params: ['u'] },
];

const MAX_LINKS = 10;

/**
 * Where a link really goes, with redirectors unwrapped locally (no request
 * is made). Null for non-web links and wrappers without a readable target.
 */
export function linkTarget(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href, location.href);
    for (let hop = 0; hop < 3; hop++) {
      const wrapper = WRAPPERS.find((w) => w.host.test(url.hostname) && w.path.test(url.pathname));
      if (!wrapper) break;
      const inner = wrapper.params.map((p) => url.searchParams.get(p)).find(Boolean);
      if (!inner) return null;
      url = new URL(inner);
    }
  } catch {
    return null;
  }
  return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
}

/** Text and real destination of the links inside a comment. */
export function commentLinks(content: Element | null): PageLink[] | undefined {
  if (!content) return undefined;
  const links: PageLink[] = [];
  for (const anchor of content.querySelectorAll('a[href]')) {
    const href = linkTarget(anchor.getAttribute('href')!);
    const text = visibleText(anchor);
    if (href && text) links.push({ text, href });
    if (links.length === MAX_LINKS) break;
  }
  return links.length > 0 ? links : undefined;
}
