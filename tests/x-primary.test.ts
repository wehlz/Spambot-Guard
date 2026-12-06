// @vitest-environment happy-dom
/**
 * Live X regression: the primary username was read from the whole
 * [data-testid="User-Name"] header text, sweeping in our own "✓" badge and
 * the "·Jan 3, 2025" date ("Angel Investor Guy✓@AngelInvestGuy·Jan 3, 2025"),
 * so "2025" fired "Username ends with digits". Also: no adapter or scanner
 * may ever read Spambot Guard's injected UI back in as page text.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { extractTwitter } from '../src/content/subject/twitter';
import { extractYouTube } from '../src/content/subject/youtube';
import { scanPage } from '../src/content/ui/scan';
import { creatorFrom, detectImpersonation, runDetection } from '../src/core';
import { visibleText } from '../src/utils/dom-helpers';

function setUrl(url: string): void {
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(url);
}

const BADGE = '<sg-badge data-spambot-guard-inline="clear" role="status">✓</sg-badge>';

/** Live X header: display-name link, OUR injected badge, @handle link, "·", date link. */
function header(handle: string, display: string, statusId: string, withBadge = true): string {
  return `
    <div data-testid="User-Name">
      <div><a href="/${handle}" role="link"><div><span>${display}</span></div></a>${withBadge ? BADGE : ''}</div>
      <div>
        <div><a href="/${handle}" role="link" tabindex="-1"><span>@${handle}</span></a></div>
        <div><span>·</span></div>
        <div><a href="/${handle}/status/${statusId}"><time datetime="2025-01-03T15:04:00.000Z">Jan 3, 2025</time></a></div>
      </div>
    </div>`;
}

const article = (handle: string, display: string, statusId: string, text: string, withBadge = true) => `
  <article data-testid="tweet">
    ${header(handle, display, statusId, withBadge)}
    <div data-testid="tweetText">${text}</div>
  </article>`;

const extract = () => extractTwitter();

afterEach(() => {
  document.body.innerHTML = '';
});

describe('X primary username comes from the author link, never the header text', () => {
  it('live header with an injected ✓ and "·Jan 3, 2025" → clean @AngelInvestGuy, score 100', async () => {
    setUrl('https://x.com/AngelInvestGuy/status/1875000000000000001');
    document.body.innerHTML = article(
      'AngelInvestGuy',
      'Angel Investor Guy',
      '1875000000000000001',
      'Three lessons from my first year of angel investing.',
    );

    const data = (await extract())!;
    expect(data.username).toBe('@AngelInvestGuy');
    expect(data.username).not.toContain('✓');
    expect(data.username).not.toContain('2025');
    expect(data.profileLink).toBe('https://x.com/AngelInvestGuy');

    const result = runDetection(data);
    expect(result.trustScore).toBe(100);
    expect(result.flags).toEqual([]);

    // impersonation.ts gets a clean creator identity
    const creator = creatorFrom(result)!;
    expect([...creator.exact]).toEqual(['angelinvestguy']);
    expect(detectImpersonation(creator, '@AngelInvestGuy', 'Thanks all!')).toBeNull(); // the creator himself
    expect(detectImpersonation(creator, '@AngelInvestGuy_Giveaway', 'hi')).toBe('impersonation');
  });

  it('reply page: the MAIN tweet (matching the URL status id) is the subject, not the parent above it', async () => {
    setUrl('https://x.com/AngelInvestGuy/status/222');
    document.body.innerHTML =
      article('ParentPoster', 'Parent Poster', '111', 'Original question?') +
      article('AngelInvestGuy', 'Angel Investor Guy', '222', 'My answer.');
    expect((await extract())!.username).toBe('@AngelInvestGuy');
  });

  it('no usable profile href → falls back to the "@handle" span (badge still ignored)', async () => {
    setUrl('https://x.com/AngelInvestGuy/status/333');
    document.body.innerHTML = `
      <article data-testid="tweet">
        <div data-testid="User-Name">
          <div><span>Angel Investor Guy</span>${BADGE}</div>
          <div><span>@AngelInvestGuy</span><span>·</span><time>Jan 3, 2025</time></div>
        </div>
        <div data-testid="tweetText">text</div>
      </article>`;
    expect((await extract())!.username).toBe('@AngelInvestGuy');
  });

  it('profile page: the URL owner, not the first (re)tweet on the timeline', async () => {
    setUrl('https://x.com/AngelInvestGuy');
    document.body.innerHTML = `
      <div data-testid="UserName"><span>Angel Investor Guy</span>${BADGE}<span>@AngelInvestGuy</span></div>
      ${article('SomeoneElse2024', 'Someone Else', '444', 'Retweeted post')}`;
    const data = (await extract())!;
    expect(data.username).toBe('@AngelInvestGuy');
    expect(runDetection(data).flags).toEqual([]);
  });
});

describe('injected Spambot Guard UI never leaks into extracted text', () => {
  it('visibleText strips badges and returns null for a badge itself', () => {
    const el = document.createElement('div');
    el.innerHTML = `Jane Doe${BADGE}<sg-badge data-spambot-guard-inline="80">80</sg-badge>`;
    expect(visibleText(el)).toBe('Jane Doe');
    expect(visibleText(el.querySelector('[data-spambot-guard-inline]'))).toBeNull();
    expect(el.textContent).toContain('✓'); // the live DOM is untouched
  });

  it('subject extraction: a badge inside the owner link is not read back', async () => {
    setUrl('https://www.youtube.com/watch?v=abc123');
    document.body.innerHTML = `
      <ytd-video-owner-renderer>
        <div id="owner-name"><a href="/@CreatorChannel">Creator Channel${BADGE}</a></div>
      </ytd-video-owner-renderer>`;
    const data = extractYouTube();
    expect(data?.username).toBe('Creator Channel');
  });

  it('comment scanner: badges inside username or content nodes are not read back on rescan', () => {
    setUrl('https://www.youtube.com/watch?v=abc123');
    document.body.innerHTML = `
      <ytd-comment-thread-renderer>
        <a id="author-text" href="/@viewer">@viewer${BADGE}</a>
        <yt-formatted-string id="content-text">Great video${BADGE}</yt-formatted-string>
      </ytd-comment-thread-renderer>`;
    const [entry] = scanPage('youtube');
    expect(entry!.data.username).toBe('viewer');
    expect(entry!.data.content).toBe('Great video');
  });
});
