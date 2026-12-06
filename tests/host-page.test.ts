// @vitest-environment happy-dom
/**
 * Host-page safety: our j / k never outlive the pill or the page, and
 * YouTube's hidden cached pages (the watch page kept around while you're on
 * Shorts or Home) are never observed or scored.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shadow } from '../src/content/ui/shadow';
import { disarmKeys, removeSummary, renderSummary, SUMMARY_ID } from '../src/content/ui/summary';
import { resetScan, scanPage } from '../src/content/ui/scan';
import { isStaleNode } from '../src/utils/dom-helpers';

const setURL = (url: string) => (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(url);

/** Press a key on the page; true when something swallowed it. */
function pressed(key: string): boolean {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  let reachedPage = false;
  const pageHandler = () => (reachedPage = true);
  document.body.addEventListener('keydown', pageHandler);
  document.body.dispatchEvent(event);
  document.body.removeEventListener('keydown', pageHandler);
  return event.defaultPrevented || !reachedPage;
}

function armViaPill(): void {
  document.body.innerHTML = '<div id="a"></div>';
  Element.prototype.scrollIntoView = vi.fn();
  renderSummary({ targets: [document.getElementById('a')!], flagged: 1, authors: 3, subject: null, showSourceContext: true });
  shadow(document.getElementById(SUMMARY_ID)!)!.querySelector<HTMLElement>('.next')!.click();
}

afterEach(() => {
  disarmKeys();
  removeSummary();
  document.body.innerHTML = '';
});

describe('j / k go back to the page', () => {
  it('are ours only after ↓ was clicked', () => {
    document.body.innerHTML = '<div></div>';
    expect(pressed('j')).toBe(false);
    armViaPill();
    expect(pressed('j')).toBe(true);
    expect(pressed('k')).toBe(true);
  });

  it('are released when the pill goes away (nothing flagged any more)', () => {
    armViaPill();
    renderSummary({ targets: [], flagged: 0, authors: 3, subject: null, showSourceContext: true });
    expect(pressed('j')).toBe(false);
    expect(pressed('k')).toBe(false);
  });

  it('are released on navigation (resetPage → removeSummary, and onNavigate → disarmKeys)', () => {
    armViaPill();
    removeSummary();
    expect(pressed('j')).toBe(false);
    armViaPill();
    disarmKeys();
    expect(pressed('k')).toBe(false);
  });

  it('Escape still releases them', () => {
    armViaPill();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(pressed('j')).toBe(false);
  });
});

const comment = (user: string, text: string) =>
  `<ytd-comment-thread-renderer><a id="author-text" href="/@${user}">@${user}</a><yt-formatted-string id="content-text">${text}</yt-formatted-string></ytd-comment-thread-renderer>`;

describe("YouTube's hidden cached pages are ignored", () => {
  beforeEach(() => resetScan());

  it('on Shorts, comments of the cached watch page are not scored', () => {
    setURL('https://www.youtube.com/shorts/abc123');
    document.body.innerHTML = `
      <ytd-page-manager>
        <ytd-watch-flexy hidden>${comment('old_video_fan', 'Comment on the video I watched before')}</ytd-watch-flexy>
        <ytd-shorts>${comment('shorts_viewer', 'Comment on the Short on screen')}</ytd-shorts>
      </ytd-page-manager>`;
    expect(scanPage('youtube').map((e) => e.data.username)).toEqual(['shorts_viewer']);
  });

  it('on Home, no cached watch-page comment is scored even without a hidden attribute', () => {
    setURL('https://www.youtube.com/');
    document.body.innerHTML = `<ytd-page-manager><ytd-watch-flexy>${comment('old_video_fan', 'Still in the DOM')}</ytd-watch-flexy><ytd-browse></ytd-browse></ytd-page-manager>`;
    expect(scanPage('youtube')).toEqual([]);
  });

  it('on a watch page, its own comments are scored and a cached Short is not', () => {
    setURL('https://www.youtube.com/watch?v=xyz');
    document.body.innerHTML = `
      <ytd-watch-flexy>${comment('watch_viewer', 'Comment on this video')}</ytd-watch-flexy>
      <ytd-shorts hidden>${comment('old_shorts_viewer', 'From a Short I left')}</ytd-shorts>`;
    expect(scanPage('youtube').map((e) => e.data.username)).toEqual(['watch_viewer']);
  });

  it('any [hidden] container is stale on every site; visible ones are not', () => {
    document.body.innerHTML = '<div hidden><p id="h"></p></div><div><p id="v"></p></div>';
    expect(isStaleNode(document.getElementById('h')!, 'reddit')).toBe(true);
    expect(isStaleNode(document.getElementById('v')!, 'reddit')).toBe(false);
  });
});
