// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { restoreAll, syncCollapsed } from '../src/content/ui/collapse';
import { renderDetails } from '../src/content/ui/details';
import { renderInlineBadges, setBadgeOptions } from '../src/content/ui/inline-badge';
import { linkTarget } from '../src/content/ui/links';
import { buildPageData, scanPage } from '../src/content/ui/scan';
import { shadow } from '../src/content/ui/shadow';
import { clearProtection, linkRisk, syncProtection } from '../src/content/ui/protection';
import { runDetection } from '../src/core';
import { disguisedLink } from '../src/core/links';
import { BADGE } from './ui-helpers';

function setUrl(url: string): void {
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(url);
}

afterEach(() => {
  setBadgeOptions({ showSourceContext: true, density: 'all' });
  restoreAll();
  clearProtection();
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

describe('collapse likely scams', () => {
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

describe('flagged-comment interaction protection', () => {
  const disguised = () => runDetection({
    username: '@helper',
    content: 'Verify here paypal.com',
    links: [{ text: 'paypal.com', href: 'https://evil.example/login' }],
    platform: 'youtube',
    url: 'https://youtube.com/watch?v=x',
  });

  it('intercepts a flagged link with destination-specific Open anyway / Cancel choices', () => {
    document.body.innerHTML = '<article id="comment"><a href="https://evil.example/login">paypal.com</a></article>';
    const root = document.getElementById('comment')!;
    const link = root.querySelector('a')!;
    const opened = vi.fn((event: Event) => event.preventDefault());
    link.addEventListener('click', opened);
    const result = disguised();
    syncProtection([{ root, result }]);

    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    const guard = document.querySelector('sg-protection')!;
    expect(shadow(guard)!.textContent).toContain('Link text says paypal.com, but the real destination is evil.example.');
    expect([...shadow(guard)!.querySelectorAll('button')].map((button) => button.textContent)).toEqual(['Open anyway', 'Cancel']);
    expect(opened).not.toHaveBeenCalled();
    shadow(guard)!.querySelectorAll('button')[0]!.click();
    expect(document.querySelector('sg-protection')).toBeNull();
    expect(opened).toHaveBeenCalledOnce();
  });

  it('subtly highlights link evidence without changing comment text or DOM structure', () => {
    document.body.innerHTML = '<article id="comment">Verify <a href="https://evil.example/login">paypal.com</a></article>';
    const root = document.getElementById('comment')!;
    const link = root.querySelector('a')!;
    const before = root.textContent;
    syncProtection([{ root, result: disguised() }]);
    expect(link.hasAttribute('data-spambot-guard-evidence')).toBe(true);
    expect(link.style.getPropertyValue('outline')).toContain('245');
    expect(root.textContent).toBe(before);
    expect(root.children).toHaveLength(1);
    clearProtection();
    expect(link.hasAttribute('data-spambot-guard-evidence')).toBe(false);
  });

  it('never blocks or changes copy, and shows a short notice for copied handles or links', () => {
    document.body.innerHTML = '<article id="comment">Message @helper at evil.example</article>';
    const root = document.getElementById('comment')!;
    syncProtection([{ root, result: disguised() }]);
    const range = document.createRange();
    range.selectNodeContents(root);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
    const copy = new Event('copy', { bubbles: true, cancelable: true });
    root.dispatchEvent(copy);
    expect(copy.defaultPrevented).toBe(false);
    const notice = document.querySelector('sg-copy-notice')!;
    expect(shadow(notice)!.textContent).toContain('verify handles and links first');
  });

  it('does nothing to links in comments the engine did not flag', () => {
    document.body.innerHTML = '<article id="comment"><a href="https://example.org/">source</a></article>';
    const root = document.getElementById('comment')!;
    const result = runDetection({ username: '@reader', content: 'Useful source', platform: 'youtube', url: 'x' });
    syncProtection([{ root, result }]);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    root.querySelector('a')!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    expect(document.querySelector('sg-protection')).toBeNull();
  });

  it('plainly names lookalike risk and the actual destination', () => {
    const result = runDetection({ username: '@trader', content: 'steamcomrnunity.com/trade', platform: 'steam', url: 'x' });
    expect(linkRisk(result, 'https://steamcomrnunity.com/trade')).toBe(
      'Possible lookalike domain: steamcomrnunity.com. Real destination: steamcomrnunity.com.',
    );
  });
});

describe('one-click account actions', () => {
  it('offers both local actions on flagged evidence and invokes the selected action', () => {
    const trust = vi.fn();
    const hide = vi.fn();
    const container = document.createElement('div');
    container.append(renderDetails(runDetection({
      username: '@helper',
      content: 'Verify here paypal.com',
      links: [{ text: 'paypal.com', href: 'https://evil.example/login' }],
      platform: 'youtube',
      url: 'x',
    }), { showSourceContext: true, actions: { trust, hide } }));
    const buttons = [...container.querySelectorAll('button')];
    expect(buttons.map((button) => button.textContent)).toEqual(['Not a scam (trust account)', 'Hide this account']);
    buttons[0]!.click();
    buttons[1]!.click();
    expect(trust).toHaveBeenCalledOnce();
    expect(hide).toHaveBeenCalledOnce();
    expect(container.textContent).toContain('MATCHED EVIDENCE (FLAGS)');
  });
});
