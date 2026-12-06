import type { ExtractedData } from '../../types';
import { hrefOf, visibleText } from '../../utils/dom-helpers';
import { subject } from './subject';

/** Post author + post body, read from the post container only (never a commenter). */
export function extractReddit(): ExtractedData | null {
  const post = document.querySelector('shreddit-post');
  if (post) {
    const username = post.getAttribute('author') || visibleText(post.querySelector('[slot="authorName"] a'));
    return subject('reddit', {
      username,
      content: visibleText(post.querySelector('[slot="text-body"], [id^="post-rtjson-content"]')),
      timestamp: post.getAttribute('created-timestamp') ?? undefined,
      profileLink: username ? `https://www.reddit.com/user/${encodeURIComponent(username)}/` : undefined,
    });
  }

  const old = document.querySelector('#siteTable .thing.link');
  if (old) {
    const author = old.querySelector('a.author');
    return subject('reddit', {
      username: old.getAttribute('data-author') || visibleText(author),
      content: visibleText(old.querySelector('.usertext-body .md')),
      timestamp: old.querySelector('time')?.getAttribute('datetime') ?? undefined,
      profileLink: hrefOf(author),
    });
  }
  return null;
}
