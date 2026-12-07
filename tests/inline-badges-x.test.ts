// @vitest-environment happy-dom
/**
 * Live-X regressions: one badge per author header, and a neutral mark (not a
 * green "100") for accounts where nothing fired.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { buildPageData } from '../src/content/ui/scan';
import { renderInlineBadges } from '../src/content/ui/inline-badge';
import { CLEAR_TOOLTIP_TEXT } from '../src/content/ui/details';
import { BADGE, isClearMark, text, tooltipText, tooltipEl, hover } from './ui-helpers';


/**
 * X's real author header: display-name link and @handle link both point at
 * /handle but sit under DIFFERENT parents inside [data-testid="User-Name"].
 */
function header(handle: string, display: string): string {
  return `
    <div data-testid="User-Name">
      <div class="name-row"><div><a href="/${handle}" role="link"><div><span>${display}</span></div></a></div></div>
      <div class="handle-row"><div><a href="/${handle}" role="link" tabindex="-1"><span>@${handle}</span></a></div>
        <div><a href="/${handle}/status/1"><time datetime="2026-11-30T12:00:00.000Z">1h</time></a></div>
      </div>
    </div>`;
}

function tweet(handle: string, display: string, text: string, quoted?: { handle: string; display: string; text: string }): string {
  return `
    <article data-testid="tweet">
      ${header(handle, display)}
      <div data-testid="tweetText">${text}</div>
      ${
        quoted
          ? `<div role="link" class="quoted">${header(quoted.handle, quoted.display)}<div data-testid="tweetText">${quoted.text}</div></div>`
          : ''
      }
    </article>`;
}


afterEach(() => {
  document.body.innerHTML = '';
  tooltipEl()?.remove();
});

describe('X: exactly one badge per author header', () => {
  it('display-name link + @handle link in one header render ONE badge', () => {
    document.body.innerHTML = tweet('janedoe', 'Jane Doe', 'Watching the launch from the beach today.');
    renderInlineBadges(buildPageData('twitter'));

    const headerEl = document.querySelector('[data-testid="User-Name"]')!;
    expect(headerEl.querySelectorAll(BADGE)).toHaveLength(1);
    expect(document.querySelectorAll(BADGE)).toHaveLength(1);

    // Rescans (infinite scroll / mutations) never add a second one.
    renderInlineBadges(buildPageData('twitter'));
    renderInlineBadges(buildPageData('twitter'));
    expect(document.querySelectorAll(BADGE)).toHaveLength(1);
  });

  it('a quoted post inside the same article gets at most one badge of its own', () => {
    document.body.innerHTML =
      tweet('janedoe', 'Jane Doe', 'This is a great thread', {
        handle: 'bobsmith',
        display: 'Bob Smith',
        text: 'Thread on rocket engines',
      }) + tweet('bobsmith', 'Bob Smith', 'Thread on rocket engines');
    renderInlineBadges(buildPageData('twitter'));

    const headers = [...document.querySelectorAll('[data-testid="User-Name"]')];
    expect(headers).toHaveLength(3); // jane, quoted bob, bob's own tweet
    for (const h of headers) expect(h.querySelectorAll(BADGE)).toHaveLength(1);

    const [first] = document.querySelectorAll('article');
    expect(first!.querySelectorAll(BADGE)).toHaveLength(2); // author + quoted author
    expect(document.querySelectorAll(BADGE)).toHaveLength(3);
  });

  it('many accounts on one timeline: badges === headers', () => {
    document.body.innerHTML = Array.from({ length: 25 }, (_, i) =>
      tweet(`user_${String.fromCharCode(97 + i)}x`, `User ${i}`, `Post number ${i} about the game last night`),
    ).join('');
    renderInlineBadges(buildPageData('twitter'));
    expect(document.querySelectorAll(BADGE)).toHaveLength(25);
  });
});

describe('unflagged accounts get a neutral mark, not a green "100"', () => {
  it('no signals → ✓ mark, no number, tooltip says so and ends with the disclaimer', () => {
    document.body.innerHTML = tweet('janedoe', 'Jane Doe', 'Watching the launch from the beach today.');
    renderInlineBadges(buildPageData('twitter'));

    const badge = document.querySelector<HTMLElement>(BADGE)!;
    expect(isClearMark(badge)).toBe(true);
    expect(text(badge)).not.toContain('100');
    expect(badge.getAttribute('data-spambot-guard-inline')).toBe('clear');
    expect(badge.getAttribute('aria-label')).toBe(CLEAR_TOOLTIP_TEXT);

    hover(badge);
    const tip = tooltipText();
    expect(tip).toContain('No scam or bot signals detected');
    expect(tip.trim().endsWith('A signal, not a verdict.')).toBe(true);
    expect(tip).not.toMatch(/\b100\b/);
    expect(tip).not.toContain('Trust Score');
    expect(tip).not.toMatch(/genuine/i);
  });

  it('a flagged account shows the numeric score with yellow/red styling', () => {
    document.body.innerHTML = tweet('promo4821', 'Promo', 'DM me for the free money method, click here');
    renderInlineBadges(buildPageData('twitter'));

    const badge = document.querySelector<HTMLElement>(BADGE)!;
    const score = Number(text(badge));
    expect(Number.isFinite(score)).toBe(true);
    expect(score).toBeLessThan(70);
    expect(badge.getAttribute('data-spambot-guard-inline')).toBe(String(score));
    expect(['medium', 'high']).toContain(badge.dataset.level);

    hover(badge);
    const tip = tooltipText();
    expect(tip).toContain(`Trust ${score}/100`);
    expect(tip).toContain('FLAGS');
    expect(tip).toContain('A signal, not a verdict.');
  });

  it('a badge updated in place switches from ✓ to a number when a signal fires', () => {
    document.body.innerHTML = tweet('janedoe', 'Jane Doe', 'Watching the launch from the beach today.');
    renderInlineBadges(buildPageData('twitter'));
    const badge = document.querySelector<HTMLElement>(BADGE)!;
    expect(isClearMark(badge)).toBe(true);

    // Same account posts spam further down the timeline (worst comment wins).
    document.body.insertAdjacentHTML('beforeend', tweet('janedoe', 'Jane Doe', 'DM me for free money, click here'));
    renderInlineBadges(buildPageData('twitter'));
    expect(document.querySelector(BADGE)).toBe(badge); // same element, updated in place
    expect(isClearMark(badge)).toBe(false);
    // One spam phrase fired (+20): the number shows (80), but low suspicion
    // stays neutral (level "low", no green), so it never reads as a vouch.
    expect(Number(text(badge))).toBe(80);
    expect(badge.getAttribute('data-spambot-guard-inline')).toBe('80');
    expect(badge.dataset.level).toBe('low');
  });
});

describe('X: badges use the page font', () => {
  it('a badge in an unstyled X name row takes the font of the tweet text, not the browser serif', () => {
    // X styles text elements only; the containers a badge sits in have no font.
    document.body.innerHTML = tweet('janedoe', 'Jane Doe', 'Watching the launch from the beach today.').replace(
      '<span>Jane Doe</span>',
      '<span style="font-family: TwitterChirp, sans-serif">Jane Doe</span>',
    );
    renderInlineBadges(buildPageData('twitter'));
    const badge = document.querySelector<HTMLElement>(BADGE)!;
    expect(badge.style.fontFamily).toContain('TwitterChirp');
  });
});
