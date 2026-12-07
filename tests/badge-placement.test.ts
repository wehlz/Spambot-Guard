// @vitest-environment happy-dom
/**
 * Badges sit at the trailing end of each comment's author / timestamp row,
 * never in front of the username; the detail popover takes the theme of the
 * thread it opens over.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { buildPageData } from '../src/content/ui/scan';
import { renderInlineBadges } from '../src/content/ui/inline-badge';
import { hideTooltip } from '../src/content/ui/tooltip';
import { setThemePreference } from '../src/content/ui/theme';
import { BADGE, hover, tooltipEl } from './ui-helpers';

afterEach(() => {
  hideTooltip();
  setThemePreference('auto');
  document.body.innerHTML = '';
  document.body.removeAttribute('style');
});

const follows = (badge: Element, el: Element) =>
  // eslint-disable-next-line no-bitwise
  (el.compareDocumentPosition(badge) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

/** New Reddit: avatar link first (no text), then the author link, then the timestamp link. */
function shreddit(author: string, text: string, reply = ''): string {
  return `
    <shreddit-comment author="${author}">
      <div slot="commentMeta">
        <faceplate-tracker><a href="/user/${author}/"><img alt=""></a></faceplate-tracker>
        <a class="author" href="/user/${author}/">${author}</a>
        <span>•</span>
        <a class="ts" href="/r/x/comments/1/c/"><faceplate-timeago><time datetime="2026-12-01T00:00:00Z">3h</time></faceplate-timeago></a>
      </div>
      <div slot="comment"><p>${text}</p></div>
      ${reply}
    </shreddit-comment>`;
}

describe('Reddit: badge trails the timestamp', () => {
  it('shreddit-comment: after the timestamp link, never before the author', () => {
    document.body.innerHTML = shreddit('Proud-Zebra9487', 'Great write-up, thanks for sharing the sources.');
    renderInlineBadges(buildPageData('reddit'));

    const badges = document.querySelectorAll(BADGE);
    expect(badges).toHaveLength(1);
    const badge = badges[0]!;
    const author = document.querySelector('a.author')!;
    const stamp = document.querySelector('a.ts')!;
    expect(badge.previousElementSibling).toBe(stamp);
    expect(follows(badge, author)).toBe(true);
    expect(badge.parentElement?.getAttribute('slot')).toBe('commentMeta');
  });

  it('nested replies each get their own badge in their own meta row', () => {
    document.body.innerHTML = shreddit('parent_user', 'Top-level comment text here.', shreddit('child_user', 'A reply to the parent.'));
    renderInlineBadges(buildPageData('reddit'));
    const metas = document.querySelectorAll('[slot="commentMeta"]');
    expect(metas).toHaveLength(2);
    for (const meta of metas) expect(meta.querySelectorAll(`:scope > ${BADGE}`)).toHaveLength(1);
    // Rescans never duplicate.
    renderInlineBadges(buildPageData('reddit'));
    expect(document.querySelectorAll(BADGE)).toHaveLength(2);
  });

  it('old Reddit: appended at the end of the tagline', () => {
    document.body.innerHTML = `
      <div class="comment"><div class="entry">
        <p class="tagline"><a class="author" href="/user/old_timer">old_timer</a> <span class="score">5 points</span> <time datetime="2026-12-01T00:00:00Z">3 hours ago</time></p>
        <div class="usertext-body"><div class="md"><p>Classic layout comment.</p></div></div>
      </div></div>`;
    renderInlineBadges(buildPageData('reddit'));
    const tagline = document.querySelector('.tagline')!;
    expect(tagline.lastElementChild?.matches(BADGE)).toBe(true);
    expect(document.querySelectorAll(BADGE)).toHaveLength(1);
  });
});

describe('other platforms: trailing end of the header row', () => {
  it('YouTube: after the published time, outside the author heading', () => {
    document.body.innerHTML = `
      <ytd-comment-view-model>
        <div id="header-author">
          <h3><a id="author-text" href="/@viewer"><span>@viewer</span></a></h3>
          <span id="published-time-text"><a href="/watch?v=x&lc=1">2 days ago</a></span>
        </div>
        <span id="content-text">Loved this video, thanks!</span>
      </ytd-comment-view-model>`;
    renderInlineBadges(buildPageData('youtube'));
    const badge = document.querySelector(BADGE)!;
    expect(badge.previousElementSibling?.id).toBe('published-time-text');
    expect(document.querySelector('h3')!.querySelector(BADGE)).toBeNull();
  });

  it('X: after the timestamp link, one per header', () => {
    document.body.innerHTML = `
      <article data-testid="tweet">
        <div data-testid="User-Name">
          <div><a href="/janedoe"><span>Jane Doe</span></a></div>
          <div><a href="/janedoe"><span>@janedoe</span></a><div><a class="ts" href="/janedoe/status/1"><time datetime="2026-12-01T00:00:00Z">1h</time></a></div></div>
        </div>
        <div data-testid="tweetText">Watching the launch today.</div>
      </article>`;
    renderInlineBadges(buildPageData('twitter'));
    expect(document.querySelectorAll(BADGE)).toHaveLength(1);
    expect(document.querySelector(BADGE)!.previousElementSibling).toBe(document.querySelector('a.ts'));
  });

  it('Steam (stacked name / timestamp rows): end of the name row', () => {
    document.body.innerHTML = `
      <div class="commentthread_comment">
        <div class="commentthread_comment_author">
          <div class="author_name_group">
            <div class="flex_row"><a class="commentthread_author_link" href="#"><bdi>Gamer</bdi></a></div>
            <div class="commentthread_comment_timestamp">1 hour ago</div>
          </div>
        </div>
        <div class="commentthread_comment_text">Nice mod!</div>
      </div>`;
    renderInlineBadges(buildPageData('steam'));
    expect(document.querySelector('.flex_row')!.lastElementChild?.matches(BADGE)).toBe(true);
    expect(document.querySelectorAll(BADGE)).toHaveLength(1);
  });

  it('Steam (inline name + timestamp): after the timestamp', () => {
    document.body.innerHTML = `
      <div class="commentthread_comment">
        <div class="commentthread_comment_author"><a class="commentthread_author_link" href="#">Gamer</a> <span class="commentthread_comment_timestamp">1 hour ago</span></div>
        <div class="commentthread_comment_text">Nice mod!</div>
      </div>`;
    renderInlineBadges(buildPageData('steam'));
    expect(document.querySelector(BADGE)!.previousElementSibling?.className).toBe('commentthread_comment_timestamp');
  });

  it('badges never wrap: nowrap and a 6px gap on the host', () => {
    document.body.innerHTML = shreddit('spacing_check', 'Checking the badge spacing.');
    renderInlineBadges(buildPageData('reddit'));
    const { style } = document.querySelector<HTMLElement>(BADGE)!;
    expect(style.getPropertyValue('margin-left')).toBe('6px');
    expect(style.getPropertyValue('white-space')).toBe('nowrap');
    expect(style.getPropertyValue('vertical-align')).toBe('middle');
    expect(style.getPropertyValue('flex-shrink')).toBe('0');
  });
});

describe('detail popover theme', () => {
  it('opens dark over a dark thread even when <html>/<body> are unpainted', () => {
    document.body.innerHTML = `<div style="background-color: rgb(14, 17, 19)">${shreddit('night_owl', 'Reading in dark mode.')}</div>`;
    renderInlineBadges(buildPageData('reddit'));
    hover(document.querySelector(BADGE)!);
    expect(tooltipEl()?.getAttribute('data-theme')).toBe('dark');
  });

  it('opens light over a light thread', () => {
    document.body.innerHTML = `<div style="background-color: rgb(255, 255, 255)">${shreddit('day_reader', 'Reading in light mode.')}</div>`;
    renderInlineBadges(buildPageData('reddit'));
    hover(document.querySelector(BADGE)!);
    expect(tooltipEl()?.getAttribute('data-theme')).toBe('light');
  });

  it('a forced Appearance wins over the page', () => {
    setThemePreference('light');
    document.body.innerHTML = `<div style="background-color: rgb(14, 17, 19)">${shreddit('forced_light', 'Forced light popover.')}</div>`;
    renderInlineBadges(buildPageData('reddit'));
    hover(document.querySelector(BADGE)!);
    expect(tooltipEl()?.getAttribute('data-theme')).toBe('light');
  });

  it('Escape and switching away close it', () => {
    document.body.innerHTML = shreddit('closer', 'Close me cleanly.');
    renderInlineBadges(buildPageData('reddit'));
    hover(document.querySelector(BADGE)!);
    expect(tooltipEl()).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(tooltipEl()).toBeNull();
    hover(document.querySelector(BADGE)!);
    dispatchEvent(new Event('blur'));
    expect(tooltipEl()).toBeNull();
  });
});
