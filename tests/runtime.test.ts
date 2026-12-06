// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serialTask } from '../src/utils/serial-task';
import { NO_CONTENT_SCRIPT_MESSAGE } from '../src/utils/messages';
import { buildPageData, scanPage, setInlineScanOverrides } from '../src/content/ui/scan';
import { renderInlineBadges } from '../src/content/ui/inline-badge';
import { extractSteam } from '../src/content/subject/steam';
import { TOOLTIP_ID } from '../src/content/ui/tooltip';
import { validateRemoteConfig } from '../src/core';
import { BADGE, text } from './ui-helpers';


function setUrl(url: string): void {
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(url);
}

afterEach(() => {
  vi.useRealTimers();
  setInlineScanOverrides();
  document.body.innerHTML = '';
});

// ---------------------------------------------------------------------------
describe('serialTask: scans requested mid-scan are queued, not dropped', () => {
  it('a burst of requests during a run collapses into exactly one follow-up', async () => {
    let calls = 0;
    let release!: () => void;
    const task = serialTask(async () => {
      calls += 1;
      if (calls === 1) await new Promise<void>((r) => (release = r));
    });
    const first = task();
    expect(task.running).toBe(true);
    void task();
    void task();
    void task();
    release();
    await first;
    await vi.waitFor(() => expect(calls).toBe(2));
    expect(task.running).toBe(false);
  });

  it('a failing run still drains the queue', async () => {
    const calls: number[] = [];
    let fail = true;
    let release!: () => void;
    const task = serialTask(async () => {
      calls.push(calls.length);
      if (fail) {
        fail = false;
        await new Promise<void>((r) => (release = r));
        throw new Error('boom');
      }
    });
    const first = task();
    void task();
    release();
    await first;
    await vi.waitFor(() => expect(calls).toEqual([0, 1]));
  });
});

// ---------------------------------------------------------------------------
function ytThread(i: number, replies: string[] = []): string {
  const reply = (r: string, j: number) => `
    <ytd-comment-view-model>
      <a id="author-text" href="/@reply${i}_${j}">@reply${i}_${j}</a>
      <span id="content-text">${r}</span>
    </ytd-comment-view-model>`;
  return `
    <ytd-comment-thread-renderer>
      <ytd-comment-view-model>
        <a id="author-text" href="/@viewer${i}">@viewer${i}</a>
        <span id="content-text">Comment number ${i} about the video.</span>
      </ytd-comment-view-model>
      <div id="replies">${replies.map(reply).join('')}</div>
    </ytd-comment-thread-renderer>`;
}

describe('inline scanning: no 150 cap, in-place badges', () => {
  it('a 300-comment thread gets 300 badges (old cap: 150)', () => {
    document.body.innerHTML = Array.from({ length: 300 }, (_, i) => ytThread(i)).join('');
    const page = buildPageData('youtube');
    expect(page.entries).toHaveLength(300);
    expect(renderInlineBadges(page)).toBe(300);
    expect(document.querySelectorAll(BADGE)).toHaveLength(300);
  });

  it('infinite scroll adds badges without replacing existing ones', () => {
    document.body.innerHTML = Array.from({ length: 5 }, (_, i) => ytThread(i)).join('');
    renderInlineBadges(buildPageData('youtube'));
    const firstBadge = document.querySelector(BADGE);

    document.body.insertAdjacentHTML('beforeend', ytThread(5) + ytThread(6));
    expect(renderInlineBadges(buildPageData('youtube'))).toBe(2); // only the new ones
    expect(document.querySelector(BADGE)).toBe(firstBadge); // same element, not re-created
    expect(document.querySelectorAll(BADGE)).toHaveLength(7);
  });

  it('a hovered tooltip survives a rescan', () => {
    document.body.innerHTML = ytThread(0) + ytThread(1);
    renderInlineBadges(buildPageData('youtube'));
    document.querySelector(BADGE)!.dispatchEvent(new Event('mouseenter'));
    expect(document.getElementById(TOOLTIP_ID)).not.toBeNull();

    document.body.insertAdjacentHTML('beforeend', ytThread(2));
    renderInlineBadges(buildPageData('youtube'));
    expect(document.getElementById(TOOLTIP_ID)).not.toBeNull();
  });

  it('badges of removed comments are cleaned up', () => {
    document.body.innerHTML = ytThread(0) + ytThread(1);
    renderInlineBadges(buildPageData('youtube'));
    document.querySelector('ytd-comment-thread-renderer')!.remove();
    renderInlineBadges(buildPageData('youtube'));
    expect(document.querySelectorAll(BADGE)).toHaveLength(1);
  });
});

describe('reply-thread extraction', () => {
  it('YouTube: top-level comment counted once; replies carry parentId/threadId', () => {
    document.body.innerHTML = ytThread(0, ['first reply', 'second reply']) + ytThread(1);
    const entries = scanPage('youtube').map((e) => e.data);
    expect(entries.map((d) => d.username)).toEqual(['viewer0', 'reply0_0', 'reply0_1', 'viewer1']);
    const [top, r1, r2, other] = entries;
    expect(r1!.threadId).toBe(top!.threadId);
    expect(r2!.parentId).toBe(top!.commentId);
    expect(other!.threadId).not.toBe(top!.threadId);
  });

  it('new Reddit: nested shreddit-comments share the top-level threadId', () => {
    document.body.innerHTML = `
      <shreddit-comment author="op_reply">
        <div slot="comment">Top level</div>
        <shreddit-comment author="child">
          <div slot="comment">Child</div>
          <shreddit-comment author="grandchild"><div slot="comment">Grandchild</div></shreddit-comment>
        </shreddit-comment>
      </shreddit-comment>`;
    const [top, child, grand] = scanPage('reddit').map((e) => e.data);
    expect([top!.username, child!.username, grand!.username]).toEqual(['op_reply', 'child', 'grandchild']);
    expect(grand!.threadId).toBe(top!.commentId);
    expect(grand!.parentId).toBe(child!.commentId);
    expect(child!.parentId).toBe(top!.commentId);
  });
});

describe('X: username heuristics run on the @handle, not the display name', () => {
  it('reads the handle from the profile link href', () => {
    setUrl('https://x.com/someone/status/1');
    document.body.innerHTML = `
      <article data-testid="tweet">
        <div data-testid="User-Name">
          <a href="/crypto84721"><span>Jessica 🌸 Official</span></a>
          <a href="/crypto84721"><span>@crypto84721</span></a>
        </div>
        <div data-testid="tweetText">Totally agree with this take.</div>
      </article>`;
    const page = buildPageData('twitter');
    expect(page.entries[0]!.data.username).toBe('crypto84721');
    expect(page.map.get('crypto84721')!.flags).toContain('Username ends with digits (common bot pattern)');
  });

  it('ignores reserved paths', () => {
    document.body.innerHTML = `
      <article data-testid="tweet">
        <div data-testid="User-Name"><a href="/i/premium">Premium</a></div>
        <div data-testid="tweetText">x</div>
      </article>`;
    expect(scanPage('twitter')).toHaveLength(0);
  });

  it('remote config accepts usernameFromHref (and rejects non-booleans)', () => {
    const base = { version: '1' };
    const rule = { root: 'article', username: 'a', content: 'p' };
    expect(validateRemoteConfig({ ...base, inlineScanRules: { twitter: [{ ...rule, usernameFromHref: true }] } }).ok).toBe(true);
    expect(validateRemoteConfig({ ...base, inlineScanRules: { twitter: [{ ...rule, usernameFromHref: 'yes' }] } }).ok).toBe(false);
  });
});

describe('Steam: the subject is never stitched from different comments', () => {
  it('discussion: OP author + OP text, not the first commenter', async () => {
    setUrl('https://steamcommunity.com/app/730/discussions/0/1234567890/');
    document.body.innerHTML = `
      <div class="commentthread_comment">
        <a class="commentthread_author_link" href="/id/first_commenter">first_commenter</a>
        <div class="commentthread_comment_text">Scam link here steamcomrnunity.com/trade</div>
      </div>
      <div class="forum_op">
        <div class="authorline"><a class="forum_op_author" href="/id/topic_starter">topic_starter</a></div>
        <div class="content">My game crashes on launch after the update, any fix?</div>
      </div>`;
    const data = extractSteam();
    expect(data?.username).toBe('topic_starter');
    expect(data?.content).toBe('My game crashes on launch after the update, any fix?');
  });

  it('profile: owner only, never a visitor comment as their text', async () => {
    setUrl('https://steamcommunity.com/id/profile_owner');
    document.body.innerHTML = `
      <div class="profile_header"><span class="actual_persona_name">Profile Owner</span></div>
      <div class="commentthread_comment">
        <a class="commentthread_author_link" href="/id/visitor">visitor</a>
        <div class="commentthread_comment_text">+rep great trader</div>
      </div>`;
    const data = extractSteam();
    expect(data?.username).toBe('Profile Owner');
    expect(data?.content).toBeNull();
  });

  it('discussion page without an OP container yields no subject rather than a guess', async () => {
    setUrl('https://steamcommunity.com/app/730/discussions/0/1234567890/');
    document.body.innerHTML = `
      <div class="commentthread_comment">
        <a class="commentthread_author_link" href="/id/a">a</a>
        <div class="commentthread_comment_text">hello</div>
      </div>`;
    expect(extractSteam()).toBeNull();
  });
});

describe('popup first-run message', () => {
  it('tells the user to reload a supported tab', () => {
    expect(NO_CONTENT_SCRIPT_MESSAGE).toBe(
      'On YouTube, Reddit, X, TikTok, or Steam? Reload the tab to start scanning.',
    );
  });
});
