import type { ExtractedData } from '../../types';
import { first, visibleText } from '../../utils/dom-helpers';
import { subject } from './subject';

const DESCRIPTION = ['[data-e2e="browse-video-desc"]', '[data-e2e="video-desc"]'];

/** Video author (from the URL, which TikTok keeps canonical) + their description. */
export function extractTikTok(): ExtractedData | null {
  const handle = location.pathname.match(/^\/@([\w.-]+)\/video\//)?.[1];
  if (!handle) return null;
  return subject('tiktok', {
    username: `@${handle}`,
    content: visibleText(first(DESCRIPTION)),
    profileLink: `https://www.tiktok.com/@${handle}`,
  });
}
