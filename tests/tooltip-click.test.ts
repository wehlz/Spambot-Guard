// @vitest-environment happy-dom
/**
 * Inline tooltip: body-level portal, hover + click-to-pin, and badge clicks
 * that never reach the page's own article / link handlers (X navigation).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildPageData } from '../src/content/ui/scan';
import { renderInlineBadges } from '../src/content/ui/inline-badge';
import { CLEAR_TOOLTIP_TEXT } from '../src/content/ui/details';
import { BADGE, hover, text, tooltipEl, tooltipText } from './ui-helpers';
import { TOOLTIP_ID } from '../src/content/ui/tooltip';


/**
 * X-like: the header sits in a role="link" container inside a clickable
 * <article> (X never nests <a> in <a>; the tweet itself is the click target).
 */
function xPage(handle: string, text: string): string {
  return `
    <article data-testid="tweet" style="overflow:hidden">
      <div role="link" tabindex="0" class="status-link">
        <div data-testid="User-Name" style="overflow:hidden">
          <div><a href="/${handle}"><span>${handle} display</span></a></div>
          <div><a href="/${handle}"><span>@${handle}</span></a></div>
        </div>
      </div>
      <div data-testid="tweetText">${text}</div>
    </article>`;
}

function setup(handle: string, text: string) {
  document.body.innerHTML = xPage(handle, text);
  renderInlineBadges(buildPageData('twitter'));
  const badge = document.querySelector<HTMLElement>(BADGE)!;
  const article = document.querySelector('article')!;
  const articleClick = vi.fn();
  const articleDown = vi.fn();
  article.addEventListener('click', articleClick);
  article.addEventListener('mousedown', articleDown);
  article.addEventListener('pointerdown', articleDown);
  return { badge, article, articleClick, articleDown };
}

const tooltip = () => tooltipEl();
const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
const escape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

afterEach(() => {
  escape(); // reset any pinned tooltip
  document.body.innerHTML = '';
});

describe('click a badge', () => {
  it('✓ badge: tooltip portals to <body> with the clear text, page handlers never fire', () => {
    const { badge, articleClick } = setup('janedoe', 'Watching the launch from the beach today.');
    expect(text(badge)).toBe('✓');

    const notCancelled = click(badge);
    expect(notCancelled).toBe(false); // preventDefault: the status <a> does not navigate
    expect(articleClick).not.toHaveBeenCalled(); // propagation stopped before the article

    const tip = tooltip()!;
    expect(tip).not.toBeNull();
    expect(tip.parentElement).toBe(document.body); // portal, not inside the header
    expect(document.querySelector('[data-testid="User-Name"]')!.contains(tip)).toBe(false);
    expect(tip.style.getPropertyValue('position')).toBe('fixed');
    expect(tooltipText()).toContain(CLEAR_TOOLTIP_TEXT);
    expect(tooltipText().trim().endsWith('A signal, not a verdict.')).toBe(true);
  });

  it('flagged badge: tooltip shows the score and the flag list', () => {
    const { badge } = setup('promo4821', 'DM me for the free money method, click here');
    expect(Number(text(badge))).toBeLessThan(100);
    click(badge);
    const tip = tooltipText();
    expect(tip).toContain('Trust Score');
    expect(tip).toContain('FLAGS');
    expect(tip).toContain('Spam phrase');
  });

  it('mousedown / pointerdown on a badge never reach the article (no drag/nav start)', () => {
    const { badge, articleDown } = setup('janedoe', 'Hello there everyone');
    badge.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    badge.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true }));
    expect(articleDown).not.toHaveBeenCalled();
  });

  it('a clicked (pinned) tooltip survives mouseleave', () => {
    const { badge } = setup('janedoe', 'Hello there everyone');
    badge.dispatchEvent(new Event('mouseenter'));
    click(badge);
    badge.dispatchEvent(new Event('mouseleave'));
    expect(tooltip()).not.toBeNull();
  });
});

describe('closing a pinned tooltip', () => {
  it('outside click closes it (and the outside click still reaches the page)', () => {
    const { badge, article, articleClick } = setup('janedoe', 'Hello there everyone');
    click(badge);
    expect(tooltip()).not.toBeNull();
    click(article.querySelector('[data-testid="tweetText"]')!);
    expect(tooltip()).toBeNull();
    expect(articleClick).toHaveBeenCalledTimes(1);
  });

  it('Escape closes it', () => {
    const { badge } = setup('janedoe', 'Hello there everyone');
    click(badge);
    escape();
    expect(tooltip()).toBeNull();
  });

  it('clicking the badge again toggles it closed', () => {
    const { badge } = setup('janedoe', 'Hello there everyone');
    click(badge);
    click(badge);
    expect(tooltip()).toBeNull();
  });
});

describe('hover still works', () => {
  it('mouseenter shows the portal tooltip, mouseleave hides it', () => {
    const { badge } = setup('janedoe', 'Hello there everyone');
    badge.dispatchEvent(new Event('mouseenter'));
    expect(tooltip()?.parentElement).toBe(document.body);
    badge.dispatchEvent(new Event('mouseleave'));
    expect(tooltip()).toBeNull();
  });

  it('only one tooltip node ever exists', () => {
    document.body.innerHTML = xPage('janedoe', 'one post here') + xPage('bobsmith', 'another post here');
    renderInlineBadges(buildPageData('twitter'));
    const [a, b] = document.querySelectorAll<HTMLElement>(BADGE);
    a!.dispatchEvent(new Event('mouseenter'));
    a!.dispatchEvent(new Event('mouseleave'));
    b!.dispatchEvent(new Event('mouseenter'));
    click(b!);
    expect(document.querySelectorAll(`#${TOOLTIP_ID}`)).toHaveLength(1);
  });
});
