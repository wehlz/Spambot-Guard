// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { extractReddit } from '../src/content/subject/reddit';
import { extractTikTok } from '../src/content/subject/tiktok';
import { extractYouTube } from '../src/content/subject/youtube';
import { runDetection } from '../src/core/engine';

/** Navigate the happy-dom window (cross-origin, so pushState can't be used). */
function setUrl(url: string): void {
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(url);
}

const SPAM_COMMENT = 'CLICK HERE for FREE MONEY dm me https://a.x https://b.x https://c.x';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('primary result never pairs the page author with a stranger’s comment', () => {
  it('YouTube: channel owner is scored without the first comment’s text', async () => {
    setUrl('https://www.youtube.com/watch?v=abc123');
    document.body.innerHTML = `
      <ytd-video-owner-renderer>
        <div id="owner-name"><a href="/@CreatorChannel">Creator Channel</a></div>
      </ytd-video-owner-renderer>
      <div id="description">Sponsor: https://s1.x https://s2.x https://s3.x</div>
      <ytd-comment-thread-renderer>
        <a id="author-text" href="/@randomviewer">@randomviewer</a>
        <yt-formatted-string id="content-text">${SPAM_COMMENT}</yt-formatted-string>
      </ytd-comment-thread-renderer>`;

    const data = extractYouTube();
    expect(data?.username).toBe('Creator Channel');
    expect(data?.content).toBeNull();

    const result = runDetection(data!);
    expect(result.trustScore).toBe(100);
    expect(result.flags.some((f) => /spam|link/i.test(f))).toBe(false);
  });

  it('new Reddit: post author + post body, not the first commenter', async () => {
    setUrl('https://www.reddit.com/r/test/comments/abc/title/');
    document.body.innerHTML = `
      <shreddit-post author="thread_op" created-timestamp="2026-11-30T12:00:00Z">
        <div slot="text-body">Looking for advice on restoring an old bike frame.</div>
      </shreddit-post>
      <shreddit-comment author="spammer_42">
        <a href="/user/spammer_42/">spammer_42</a>
        <div slot="comment">${SPAM_COMMENT}</div>
      </shreddit-comment>`;

    const data = extractReddit();
    expect(data?.username).toBe('thread_op');
    expect(data?.content).toBe('Looking for advice on restoring an old bike frame.');
    expect(data?.timestamp).toBe('2026-11-30T12:00:00Z');
  });

  it('old Reddit: post entry author, not a comment author', async () => {
    setUrl('https://old.reddit.com/r/test/comments/abc/title/');
    document.body.innerHTML = `
      <div class="commentarea">
        <div class="comment"><a class="author" href="/user/early_commenter">early_commenter</a>
          <div class="usertext-body"><div class="md">${SPAM_COMMENT}</div></div></div>
      </div>
      <div id="siteTable">
        <div class="thing link" data-author="old_op">
          <a class="author" href="https://old.reddit.com/user/old_op">old_op</a>
          <div class="usertext-body"><div class="md">My post body.</div></div>
        </div>
      </div>`;

    const data = extractReddit();
    expect(data?.username).toBe('old_op');
    expect(data?.content).toBe('My post body.');
  });

  it('TikTok: video author + their own description, never a comment', async () => {
    setUrl('https://www.tiktok.com/@dancer/video/123');
    document.body.innerHTML = `
      <span data-e2e="browse-username">dancer</span>
      <div data-e2e="browse-video-desc">New routine, hope you like it</div>
      <div data-e2e="comment-item">
        <a href="/@spam_bot">spam_bot</a>
        <p data-e2e="comment-level-1">${SPAM_COMMENT}</p>
      </div>`;

    const data = extractTikTok();
    // Config path returns "dancer", fallback path "@dancer" (pre-existing
    // inconsistency); both normalize to the same key downstream.
    expect(data?.username?.replace(/^@/, '')).toBe('dancer');
    expect(data?.content).toBe('New routine, hope you like it');
  });
});
