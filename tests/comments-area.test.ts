// @vitest-environment happy-dom
/**
 * SPA navigation: the content script must stay bound to the comments
 * container on screen. A hidden or replaced container falls back to the
 * body, never to a dormant secondary container, so new comments are seen.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { commentsArea, watchCommentsArea, type AreaWatcher } from '../src/content/comments-area';

const setURL = (url: string) => (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(url);
/** Let MutationObserver callbacks run. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

let watcher: AreaWatcher | undefined;
afterEach(() => {
  watcher?.disconnect();
  watcher = undefined;
  document.body.innerHTML = '';
});

/** Desktop watch page: comments section plus YouTube's dormant engagement panel. */
function youtubeWatchPage(commentsHidden: boolean): void {
  document.body.innerHTML = `
    <ytd-app><ytd-page-manager>
      <ytd-watch-flexy>
        <div id="below"><ytd-comments id="comments" ${commentsHidden ? 'hidden' : ''}><div id="contents"></div></ytd-comments></div>
        <ytd-engagement-panel-section-list-renderer target-id="engagement-panel-comments-section"></ytd-engagement-panel-section-list-renderer>
      </ytd-watch-flexy>
    </ytd-page-manager></ytd-app>`;
}

const addComment = (parent: Element, text: string) => {
  const c = document.createElement('ytd-comment-view-model');
  c.textContent = text;
  parent.append(c);
};

describe('YouTube SPA transition (video → video, search → video)', () => {
  it('hidden ytd-comments → watches the body, never the dormant engagement panel', () => {
    setURL('https://www.youtube.com/watch?v=next');
    youtubeWatchPage(true);
    expect(commentsArea('youtube')).toBeNull();
    watcher = watchCommentsArea('youtube', () => {}, () => {});
    watcher.bind();
    expect(watcher.observed).toBe(document.body);
    expect(watcher.observed?.tagName).not.toBe('YTD-ENGAGEMENT-PANEL-SECTION-LIST-RENDERER');
  });

  it('sees the new comments while hidden, then rebinds once ytd-comments is visible again', async () => {
    setURL('https://www.youtube.com/watch?v=next');
    youtubeWatchPage(true);
    const onMutations = vi.fn();
    watcher = watchCommentsArea('youtube', onMutations, () => {});
    watcher.bind();

    // YouTube un-hides the section and streams the new video's comments in.
    const comments = document.querySelector('ytd-comments')!;
    comments.removeAttribute('hidden');
    addComment(comments.querySelector('#contents')!, 'First comment on the new video');
    await flush();
    expect(onMutations).toHaveBeenCalled();

    // The scan after those mutations rebinds to the container itself.
    watcher.bind();
    expect(watcher.observed).toBe(comments);
    onMutations.mockClear();
    addComment(comments.querySelector('#contents')!, 'Second comment');
    await flush();
    expect(onMutations).toHaveBeenCalled();
  });

  it('a visible ytd-comments that gets hidden mid-page triggers a rebind to the body and a rescan', async () => {
    setURL('https://www.youtube.com/watch?v=first');
    youtubeWatchPage(false);
    const onRebind = vi.fn();
    watcher = watchCommentsArea('youtube', () => {}, onRebind);
    watcher.bind();
    const comments = document.querySelector('ytd-comments')!;
    expect(watcher.observed).toBe(comments);

    comments.setAttribute('hidden', ''); // SPA navigation starts
    await flush();
    expect(onRebind).toHaveBeenCalled();
    expect(watcher.observed).toBe(document.body);
  });

  it('a cached watch page behind Shorts is never bound', () => {
    setURL('https://www.youtube.com/shorts/abc');
    youtubeWatchPage(false);
    watcher = watchCommentsArea('youtube', () => {}, () => {});
    watcher.bind();
    expect(watcher.observed).toBe(document.body);
  });
});

describe('container replaced by SPA navigation (Reddit, TikTok)', () => {
  it('Reddit: a detached comment tree rebinds to the body, then to the new tree', async () => {
    setURL('https://www.reddit.com/r/test/comments/1/first/');
    document.body.innerHTML = '<main><shreddit-comment-tree id="old"></shreddit-comment-tree></main>';
    const onRebind = vi.fn();
    const onMutations = vi.fn();
    watcher = watchCommentsArea('reddit', onMutations, onRebind);
    watcher.bind();
    expect(watcher.observed?.id).toBe('old');

    // Post → post: the old tree is removed; the new one mounts a moment later.
    document.querySelector('#old')!.remove();
    await flush();
    expect(onRebind).toHaveBeenCalled();
    expect(watcher.observed).toBe(document.body);

    const fresh = document.createElement('shreddit-comment-tree');
    fresh.id = 'new';
    document.querySelector('main')!.append(fresh);
    await flush();
    expect(onMutations).toHaveBeenCalled(); // the body sees the new tree mount

    watcher.bind();
    expect(watcher.observed?.id).toBe('new');
    onMutations.mockClear();
    fresh.append(document.createElement('shreddit-comment'));
    await flush();
    expect(onMutations).toHaveBeenCalled();
  });

  it('TikTok: a replaced comment list rebinds and keeps receiving comments', async () => {
    setURL('https://www.tiktok.com/@a/video/1');
    document.body.innerHTML = '<div id="app"><div data-e2e="comment-list" id="list1"></div></div>';
    const onRebind = vi.fn();
    const onMutations = vi.fn();
    watcher = watchCommentsArea('tiktok', onMutations, onRebind);
    watcher.bind();
    expect(watcher.observed?.id).toBe('list1');

    document.querySelector('#app')!.innerHTML = '<div data-e2e="comment-list" id="list2"></div>';
    await flush();
    expect(onRebind).toHaveBeenCalled();
    // The rebind already found the new list.
    expect(watcher.observed?.id).toBe('list2');

    onMutations.mockClear();
    const item = document.createElement('div');
    item.setAttribute('data-e2e', 'comment-item');
    document.querySelector('#list2')!.append(item);
    await flush();
    expect(onMutations).toHaveBeenCalled();
  });

  it('bind() is a no-op while the same container is still live', () => {
    setURL('https://www.reddit.com/r/test/comments/1/x/');
    document.body.innerHTML = '<shreddit-comment-tree></shreddit-comment-tree>';
    watcher = watchCommentsArea('reddit', () => {}, () => {});
    watcher.bind();
    const first = watcher.observed;
    watcher.bind();
    expect(watcher.observed).toBe(first);
  });
});
