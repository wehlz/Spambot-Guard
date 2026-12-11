/**
 * Which element the content script watches for new comments, and keeping
 * that binding live across SPA navigation.
 *
 * The comments container on screen is watched when there is one. When it is
 * missing or hidden (YouTube hides `ytd-comments` while it swaps videos, and
 * Reddit / TikTok replace theirs between posts), the whole body is watched
 * instead until it is back. There is never a fallback to another container:
 * a dormant one (YouTube's desktop engagement panel) never mutates, so
 * binding to it would leave the new page's comments unscanned.
 */
import { PLATFORMS } from '../platforms';
import type { Platform } from '../types';
import { isStaleNode } from '../utils/dom-helpers';

const AREA_OPTIONS: MutationObserverInit = { childList: true, subtree: true, characterData: true };
/** Catches the watched container being removed or hidden: structure and `hidden` only. */
const WATCHDOG_OPTIONS: MutationObserverInit = { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] };

/** The comments container on screen, or null when it is missing or hidden. */
export function commentsArea(platform: string): Element | null {
  const selector = PLATFORMS[platform as Platform]?.commentsArea;
  if (!selector) return null;
  for (const el of document.querySelectorAll(selector)) {
    if (!isStaleNode(el, platform)) return el;
  }
  return null;
}

export interface AreaWatcher {
  /** Watch the container on screen, else the body. Cheap when nothing changed. */
  bind(): void;
  disconnect(): void;
  /** The element being watched (the body while the container is away). */
  readonly observed: Element | null;
}

/**
 * `onMutations` receives every mutation in the watched element. `onRebind`
 * runs when the watched container was removed or hidden and the watcher
 * moved on, so the caller can rescan.
 */
export function watchCommentsArea(platform: string, onMutations: MutationCallback, onRebind: () => void): AreaWatcher {
  let observed: Element | null = null;
  const observer = new MutationObserver(onMutations);

  const live = (): boolean =>
    observed !== null && (observed === document.body || (observed.isConnected && !isStaleNode(observed, platform)));

  // Only while a container (not the body) is watched: O(1) per batch.
  const watchdog = new MutationObserver(() => {
    if (live()) return;
    bind();
    onRebind();
  });

  function bind(): void {
    const area = commentsArea(platform) ?? document.body;
    if (!area || (area === observed && live())) return;
    observer.disconnect();
    watchdog.disconnect();
    observer.observe(area, AREA_OPTIONS);
    if (area !== document.body && document.body) watchdog.observe(document.body, WATCHDOG_OPTIONS);
    observed = area;
  }

  return {
    bind,
    disconnect() {
      observer.disconnect();
      watchdog.disconnect();
      observed = null;
    },
    get observed() {
      return observed;
    },
  };
}
