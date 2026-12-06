import type { ExtractedData } from '../../types';
import { first, hrefOf, visibleText } from '../../utils/dom-helpers';
import { subject } from './subject';

/**
 * Steam pages mix the subject with many commenters, so the author and text
 * always come from the same container, never "first author on the page".
 */
export function extractSteam(): ExtractedData | null {
  const path = location.pathname;

  if (/\/discussions\/[^/]+\/\d+/.test(path) || path.includes('/forum')) {
    const op = document.querySelector('.forum_op');
    if (!op) return null;
    const author = first(['.forum_op_author', '.authorline a', 'a[href*="/profiles/"]', 'a[href*="/id/"]'], op);
    const date = first(['.date'], op);
    return subject('steam', {
      username: visibleText(author),
      content: visibleText(first(['.content', '.forum_op_content'], op)),
      timestamp: date?.getAttribute('title') || visibleText(date) || undefined,
      profileLink: hrefOf(author),
      metadata: { pageType: 'discussion' },
    });
  }

  if (path.includes('/sharedfiles') || path.includes('/workshop')) {
    const author = first(['.workshopItemAuthorName a', '.workshopItemAuthorName']);
    return subject('steam', {
      username: visibleText(author),
      content: visibleText(document.querySelector('.workshopItemDescription')),
      profileLink: hrefOf(author),
      metadata: { pageType: 'workshop' },
    });
  }

  // Profile: the owner only. Profile comments are other people's words.
  const profile = path.match(/\/((?:profiles|id)\/([^/?#]+))\/?(?:home\/?)?$/i);
  if (!profile) return null;
  return subject('steam', {
    username:
      visibleText(first(['.profile_header .actual_persona_name', '.actual_persona_name', '.profile_actual_name'])) ||
      decodeURIComponent(profile[2]!),
    content: null,
    profileLink: `https://steamcommunity.com/${profile[1]}`,
    metadata: { pageType: 'profile' },
  });
}
