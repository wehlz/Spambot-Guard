/**
 * Where a badge goes: the trailing end of the comment's author / timestamp
 * header row, never in front of the username and never over the vote,
 * reply or menu buttons. Every lookup is scoped to the comment's own header
 * (nested replies have their own), and anything unexpected falls back to
 * "right after the username".
 */

/** Author headers with several links to one account (X: display name + @handle). */
export const AUTHOR_HEADER = '[data-testid="User-Name"], [data-testid="UserName"]';

export interface BadgeSlot {
  /** Reference element. */
  el: HTMLElement;
  /** `after`: the badge follows `el`; `append`: it is `el`'s last child. */
  mode: 'after' | 'append';
}

const asSlot = (el: Element | null | undefined, mode: BadgeSlot['mode'] = 'after'): BadgeSlot | null =>
  el instanceof HTMLElement ? { el, mode } : null;

/** The link wrapping a timestamp (or the timestamp itself), inside `within`. */
function timestampSlot(time: Element | null, within: Element): BadgeSlot | null {
  if (!time) return null;
  const link = time.closest('a');
  return asSlot(link && within.contains(link) ? link : time);
}

/** The first match inside `root` that belongs to `root`, not to a nested reply. */
function ownMatch(root: HTMLElement, selector: string, nested: string): Element | null {
  for (const el of root.querySelectorAll(selector)) {
    if (el.parentElement?.closest(nested) === root) return el;
  }
  return null;
}

const SHREDDIT = 'shreddit-comment';

/**
 * New Reddit. The first `/user/` link in a comment is the text-less avatar,
 * right in front of the handle, so it is never a target. In order: the end
 * of the comment's own `[slot="commentMeta"]` row (after the timestamp,
 * flair and bullets, at any depth); else after its timestamp; else after
 * the wrapper of the visible handle.
 */
function shredditSlot(root: HTMLElement): BadgeSlot | null {
  const meta = ownMatch(root, '[slot="commentMeta"]', SHREDDIT);
  if (meta) return asSlot(meta, 'append');

  const time = ownMatch(root, 'faceplate-timeago', SHREDDIT) ?? ownMatch(root, 'time', SHREDDIT);
  if (time) return timestampSlot(time, root);

  for (const link of root.querySelectorAll('a[href*="/user/"]')) {
    if (link.parentElement?.closest(SHREDDIT) !== root) continue;
    if (link.closest('[slot="commentAvatar"]') || !link.textContent?.trim()) continue;
    // Climb single-child wrappers (faceplate-hovercard, span) to the handle's wrapper.
    let el: Element = link;
    while (el.parentElement && el.parentElement !== root && el.parentElement.childElementCount === 1) el = el.parentElement;
    return asSlot(el);
  }
  return null;
}

function redditSlot(root: HTMLElement): BadgeSlot | null {
  if (root.tagName === 'SHREDDIT-COMMENT') return shredditSlot(root);
  if (root.classList.contains('comment')) {
    // Old Reddit: the end of the comment's own tagline.
    return asSlot(root.querySelector(':scope > .entry > .tagline, :scope > .entry .tagline'), 'append');
  }
  return null;
}

function youtubeSlot(root: HTMLElement): BadgeSlot | null {
  // The comment's own header comes before its replies in DOM order.
  const header = root.querySelector('#header-author');
  return header ? asSlot(header.querySelector('#published-time-text, .published-time-text')) : null;
}

function xSlot(anchor: HTMLElement): BadgeSlot | null {
  const header = anchor.closest(AUTHOR_HEADER);
  return header ? timestampSlot(header.querySelector('time'), header) : null;
}

function steamSlot(root: HTMLElement): BadgeSlot | null {
  // Current layout stacks the name row over the timestamp: end of the name row.
  const row = root.querySelector('.commentthread_author_link')?.closest('.flex_row');
  if (row && root.contains(row)) return asSlot(row, 'append');
  // Older inline layout: name and timestamp share one line.
  return asSlot(root.querySelector('.commentthread_comment_timestamp, .comment_date'));
}

/**
 * The trailing header slot for a comment. `anchor` is the username element
 * (or the comment root when there is none); `root` is the comment, absent
 * for username-only fallbacks outside comments.
 */
export function badgeSlot(platform: string, anchor: HTMLElement, root?: HTMLElement): BadgeSlot {
  let slot: BadgeSlot | null = null;
  try {
    if (platform === 'twitter') slot = xSlot(anchor);
    else if (root && platform === 'reddit') slot = redditSlot(root);
    else if (root && platform === 'youtube') slot = youtubeSlot(root);
    else if (root && platform === 'steam') slot = steamSlot(root);
    // TikTok: the username sits alone on its header line, so after it is the trailing end.
  } catch {
    slot = null;
  }
  return slot ?? { el: anchor, mode: 'after' };
}
