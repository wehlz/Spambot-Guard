// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { restoreAll, syncCollapsed } from '../src/content/ui/collapse';
import { renderInlineBadges, setBadgeOptions } from '../src/content/ui/inline-badge';
import { linkTarget } from '../src/content/ui/links';
import { buildPageData, scanPage } from '../src/content/ui/scan';
import { shadow } from '../src/content/ui/shadow';
import { runDetection } from '../src/core';
import { disguisedLink } from '../src/core/links';
import { BADGE } from './ui-helpers';

function setUrl(url: string): void {
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(url);
}

afterEach(() => {
  setBadgeOptions({ showSourceContext: true, density: 'all' });
  restoreAll();
  document.body.innerHTML = '';
});

describe('link targets are read locally', () => {
  it.each([
    ['https://www.youtube.com/redirect?event=comments&q=https%3A%2F%2Fevil.example%2Fx', 'https://evil.example/x'],
    ['https://steamcommunity.com/linkfilter/?url=https://steamcornmunity.ru/trade', 'https://steamcornmunity.ru/trade'],
    ['https://www.google.com/url?q=https://example.org/a', 'https://example.org/a'],
    ['https://out.reddit.com/t3_x?url=https%3A%2F%2Fsite.example%2F', 'https://site.example/'],
    ['https://example.org/plain', 'https://example.org/plain'],
  ])('%s → %s', (href, target) => expect(linkTarget(href)).toBe(target));

  it('drops non-web links and wrappers without a target', () => {
    expect(linkTarget('mailto:a@b.c')).toBeNull();
    expect(linkTarget('https://www.youtube.com/redirect?event=comments')).toBeNull();
  });

  it('the scanner records each comment link with its real destination', () => {
    setUrl('https://www.youtube.com/watch?v=abc');
    document.body.innerHTML = `
      <ytd-comment-thread-renderer>
        <a id="author-text" href="/@viewer">@viewer</a>
        <yt-formatted-string id="content-text">verify at <a href="https://www.youtube.com/redirect?q=https%3A%2F%2Fpaypa1-login.example%2F">paypal.com</a></yt-formatted-string>
      </ytd-comment-thread-renderer>`;
    expect(scanPage('youtube')[0]!.data.links).toEqual([{ text: 'paypal.com', href: 'https://paypa1-login.example/' }]);
  });
});

describe('disguised links', () => {
  const link = (text: string, href: string) => [{ text, href }];

  it('flags link text that names a different site than the link opens', () => {
    expect(disguisedLink(link('paypal.com', 'https://paypa1-login.example/'))).toEqual({ shown: 'paypal.com', opens: 'paypa1-login.example' });
    const r = runDetection({ username: 'helper', content: 'verify at paypal.com', links: link('paypal.com', 'https://evil.example/'), platform: 'reddit', url: '' });
    expect(r.flags).toContain('Disguised link (shows paypal.com, opens evil.example)');
    expect(r.trustScore).toBeLessThan(70);
  });

  it.each([
    ['same site, any path', 'github.com/wehlz', 'https://github.com/wehlz/Spambot-Guard'],
    ['same owner', 'youtube.com/watch?v=1', 'https://youtu.be/1'],
    ['archive mirror of a paywalled article', 'nytimes.com/2026/story', 'https://archive.ph/abc12'],
    ['X shortener (target unknowable offline)', 'example.com/post…', 'https://t.co/abc'],
    ['prose link text', 'read this', 'https://example.org/'],
    ['sentence containing a domain', 'more on bbc.co.uk here', 'https://example.org/'],
  ])('stays clean: %s', (_label, text, href) => expect(disguisedLink(link(text, href))).toBeNull());

  it('catches a typo-squatted host hidden behind innocent link text', () => {
    const r = runDetection({ username: 'trader', content: 'my trade offer', links: link('my trade offer', 'https://steamcornmunity.ru/tradeoffer'), platform: 'steam', url: '' });
    expect(r.flags).toContain('Lookalike domain (steamcornmunity.ru)');
  });
});

const thread = (user: string, text: string) =>
  `<ytd-comment-thread-renderer><a id="author-text" href="/@${user}">@${user}</a><yt-formatted-string id="content-text">${text}</yt-formatted-string></ytd-comment-thread-renderer>`;

describe('badge density', () => {
  it('flagged-only: no ✓ on clean accounts, a badge on flagged ones', () => {
    setUrl('https://www.youtube.com/watch?v=abc');
    document.body.innerHTML = thread('viewer', 'Great breakdown of the build') + thread('promo4821', 'DM me for the free money method, click here');
    setBadgeOptions({ showSourceContext: true, density: 'flagged' });
    renderInlineBadges(buildPageData('youtube'));
    const badges = [...document.querySelectorAll(BADGE)];
    expect(badges).toHaveLength(1);
    expect(badges[0]!.getAttribute('data-spambot-guard-inline')).not.toBe('clear');

    setBadgeOptions({ showSourceContext: true, density: 'all' });
    renderInlineBadges(buildPageData('youtube'));
    expect(document.querySelectorAll(BADGE)).toHaveLength(2);
  });
});

describe('collapse likely scams (opt-in)', () => {
  it('folds the comment behind "Show anyway", which brings it back for good', () => {
    document.body.innerHTML = '<div id="c">scam</div>';
    const comment = document.getElementById('c')!;
    syncCollapsed(new Map([[comment, 'Contact handoff']]));
    expect(comment.style.getPropertyValue('display')).toBe('none');
    const placeholder = comment.previousElementSibling!;
    expect(placeholder.tagName).toBe('SG-COLLAPSED');
    expect(shadow(placeholder)!.textContent).toContain('Contact handoff');

    shadow(placeholder)!.querySelector('button')!.click();
    expect(comment.style.getPropertyValue('display')).toBe('');
    expect(comment.previousElementSibling).toBeNull();
    syncCollapsed(new Map([[comment, 'Contact handoff']]));
    expect(comment.style.getPropertyValue('display')).toBe(''); // revealed stays revealed
  });

  it('unfolds when the comment no longer qualifies (setting off, comment edited)', () => {
    document.body.innerHTML = '<div id="c">scam</div>';
    const comment = document.getElementById('c')!;
    syncCollapsed(new Map([[comment, 'Wallet drainer or airdrop phishing']]));
    syncCollapsed(new Map());
    expect(comment.style.getPropertyValue('display')).toBe('');
    expect(document.querySelector('sg-collapsed')).toBeNull();
  });
});
