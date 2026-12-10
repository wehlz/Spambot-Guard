// @vitest-environment happy-dom
/**
 * Inline tooltip: body-level portal, hover + click-to-pin, and badge clicks
 * that never reach the page's own article / link handlers (X navigation).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildPageData } from '../src/content/ui/scan';
import { renderInlineBadges, setAccountActionHandler } from '../src/content/ui/inline-badge';
import { CLEAR_TOOLTIP_TEXT } from '../src/content/ui/details';
import { BADGE, hover, isClearMark, text, tooltipEl, tooltipText } from './ui-helpers';
import { shadow } from '../src/content/ui/shadow';
import { HOVER_DELAY_MS, TOOLTIP_ID } from '../src/content/ui/tooltip';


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
  setAccountActionHandler();
  escape(); // reset any pinned tooltip
  document.body.innerHTML = '';
});

describe('click a badge', () => {
  it('✓ badge: tooltip portals to <body> with the clear text, page handlers never fire', () => {
    const { badge, articleClick } = setup('janedoe', 'Watching the launch from the beach today.');
    expect(isClearMark(badge)).toBe(true);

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

  it('flagged badge: tooltip leads with reason chips and a plain headline, score secondary', () => {
    const { badge } = setup('promo4821', 'DM me for the free money method, click here');
    const score = Number(text(badge));
    expect(score).toBeLessThan(100);
    click(badge);
    const tip = tooltipText();
    expect(tip.startsWith('Bot-like account')).toBe(true); // chip first
    expect(tip).toMatch(/Worth a second look|Likely automated/);
    expect(tip).toContain(`Trust ${score}/100`);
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

  it('pinned flagged tooltip actions stay clickable and do not reach the host page', () => {
    const action = vi.fn();
    setAccountActionHandler(action);
    const { badge, articleClick } = setup('trade_helper', 'Accept here: steamcomrnunity.com/trade');
    click(badge);
    const buttons = [...shadow(tooltip()!)!.querySelectorAll('button')];
    expect(buttons.map((button) => button.textContent)).toEqual(['Not a scam (trust account)', 'Hide this account']);
    buttons[1]!.click();
    expect(action).toHaveBeenCalledWith('hide', expect.objectContaining({ suspicionLevel: 'high' }));
    expect(articleClick).not.toHaveBeenCalled();
  });
});

describe('keyboard', () => {
  const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

  it('badges are focusable buttons, not live regions', () => {
    const { badge } = setup('janedoe', 'Hello there everyone');
    expect(badge.getAttribute('role')).toBe('button');
    expect(badge.tabIndex).toBe(0);
  });

  it('Enter pins the tooltip without reaching the page; Space toggles it; Escape closes it', () => {
    const { badge, article } = setup('promo4821', 'DM me for the free money method, click here');
    const pageKeys = vi.fn();
    article.addEventListener('keydown', pageKeys);
    key(badge, 'Enter');
    expect(tooltip()).not.toBeNull();
    expect(pageKeys).not.toHaveBeenCalled();
    key(badge, ' ');
    expect(tooltip()).toBeNull();
    key(badge, ' ');
    expect(tooltip()).not.toBeNull();
    escape();
    expect(tooltip()).toBeNull();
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
  it('mouseenter shows the portal tooltip after the hover delay, mouseleave hides it', () => {
    const { badge } = setup('janedoe', 'Hello there everyone');
    hover(badge);
    expect(tooltip()?.parentElement).toBe(document.body);
    badge.dispatchEvent(new Event('mouseleave'));
    expect(tooltip()).toBeNull();
  });

  it('a pointer passing over a badge (leaving within the delay) shows nothing', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { badge } = setup('janedoe', 'Hello there everyone');
    badge.dispatchEvent(new Event('mouseenter'));
    vi.advanceTimersByTime(HOVER_DELAY_MS - 20);
    badge.dispatchEvent(new Event('mouseleave'));
    vi.advanceTimersByTime(200);
    vi.useRealTimers();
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
