// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { extractTwitter } from '../src/content/subject/twitter';
import { extractYouTube } from '../src/content/subject/youtube';
import { scanPage } from '../src/content/ui/scan';
import { runDetection, scoreComments, scoreHeuristics } from '../src/core';
import type { ExtractedData } from '../src/types';

function setUrl(url: string): void {
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(url);
}

const header = (handle: string, statusId: string) => `
  <div data-testid="User-Name">
    <a href="/${handle}" role="link"><span>${handle}</span></a>
    <a href="/${handle}/status/${statusId}"><time datetime="2026-11-30T12:00:00.000Z">1h</time></a>
  </div>`;

afterEach(() => {
  document.body.innerHTML = '';
});

describe('X', () => {
  it('a reply page scores the main tweet on its own text, not the parent above it', () => {
    setUrl('https://x.com/replier/status/222');
    document.body.innerHTML = `
      <article data-testid="tweet">${header('parent', '111')}<div data-testid="tweetText">Free money, DM me</div></article>
      <article data-testid="tweet">${header('replier', '222')}<div data-testid="tweetText">My answer.</div></article>`;
    expect(extractTwitter()).toMatchObject({ username: '@replier', content: 'My answer.' });
  });

  it('a quote tweet with no text of its own is not scored on the quoted text', () => {
    setUrl('https://x.com/home');
    document.body.innerHTML = `
      <article data-testid="tweet">${header('quoter', '1')}
        <div role="link">${header('quoted', '2')}<div data-testid="tweetText">quoted words</div></div>
      </article>`;
    const [entry] = scanPage('twitter');
    expect(entry!.data.username).toBe('quoter');
    expect(entry!.data.content).toBeNull();
  });

  it('the quoting text is still read when present', () => {
    setUrl('https://x.com/home');
    document.body.innerHTML = `
      <article data-testid="tweet">${header('quoter', '1')}<div data-testid="tweetText">my take</div>
        <div role="link">${header('quoted', '2')}<div data-testid="tweetText">quoted words</div></div>
      </article>`;
    expect(scanPage('twitter')[0]!.data.content).toBe('my take');
  });
});

describe('YouTube page subject', () => {
  it('never takes a commenter or recommended channel as the creator', () => {
    setUrl('https://www.youtube.com/watch?v=abc');
    document.body.innerHTML = `
      <ytd-compact-video-renderer><a href="/@sidebar_channel">Sidebar Channel</a></ytd-compact-video-renderer>
      <ytd-comment-thread-renderer><a id="author-text" href="/@commenter">@commenter</a></ytd-comment-thread-renderer>`;
    expect(extractYouTube()).toBeNull();
  });

  it('ignores the previous video owner until the player reports the new video', () => {
    setUrl('https://www.youtube.com/watch?v=new');
    const owner = '<ytd-video-owner-renderer><ytd-channel-name><a href="/@OldChannel">Old Channel</a></ytd-channel-name></ytd-video-owner-renderer>';
    document.body.innerHTML = `<ytd-watch-flexy video-id="old">${owner}</ytd-watch-flexy>`;
    expect(extractYouTube()).toBeNull();
    document.body.innerHTML = `<ytd-watch-flexy video-id="new">${owner}</ytd-watch-flexy>`;
    expect(extractYouTube()?.username).toBe('Old Channel');
  });

  it('Shorts: the active reel’s channel is the subject', () => {
    setUrl('https://www.youtube.com/shorts/xyz');
    document.body.innerHTML = `
      <ytd-reel-video-renderer><div id="channel-name"><a href="/@PrevShort">Prev Short</a></div></ytd-reel-video-renderer>
      <ytd-reel-video-renderer is-active><div id="channel-name"><a href="/@ShortsCreator">Shorts Creator</a></div></ytd-reel-video-renderer>`;
    expect(extractYouTube()).toMatchObject({ username: 'Shorts Creator', metadata: { videoId: 'xyz' } });
  });
});

describe('results never vouch and never invent a score', () => {
  it('a green result with flags does not say "appears genuine"', () => {
    const r = scoreHeuristics({ score: 10, flags: ['Very short comment'] });
    expect(r.suspicionLevel).toBe('low');
    expect(r.recommendation).not.toMatch(/genuine/i);
  });

  it('a failed analysis is skipped: no badge instead of a yellow 50', () => {
    const broken = { username: 'person', content: { length: 5 }, platform: 'reddit', url: '' } as unknown as ExtractedData;
    expect(runDetection(broken).skipped).toBe(true);
    expect(scoreComments([broken]).size).toBe(0);
  });
});
