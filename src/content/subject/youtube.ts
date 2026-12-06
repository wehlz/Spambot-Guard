import type { ExtractedData } from '../../types';
import { first, hrefOf, visibleText } from '../../utils/dom-helpers';
import { subject } from './subject';

/**
 * Owner link of the video being watched. Scoped to the owner block only:
 * any other `/@handle` on the page is a commenter or a recommendation.
 */
const WATCH_OWNER = [
  'ytd-watch-metadata ytd-video-owner-renderer ytd-channel-name a',
  'ytd-video-owner-renderer ytd-channel-name a',
  'ytd-video-owner-renderer #owner-name a',
  '#owner #channel-name a',
];

/** Channel bar of the Short currently on screen. */
const SHORTS_OWNER = [
  'ytd-reel-video-renderer[is-active] .ytReelChannelBarViewModelChannelName a',
  'ytd-reel-video-renderer[is-active] #channel-name a',
  'ytd-reel-video-renderer[is-active] a[href^="/@"]',
];

/** The channel is the subject; its description (sponsors, socials) is not scored. */
export function extractYouTube(): ExtractedData | null {
  const { pathname, search } = location;
  const shortId = pathname.match(/^\/shorts\/([\w-]+)/)?.[1];
  const videoId = shortId ?? (pathname === '/watch' ? new URLSearchParams(search).get('v') : null);
  if (!videoId) return null;

  // After SPA navigation YouTube reuses the watch page and swaps the owner
  // block in later; until the player reports the new video, it is stale.
  const flexy = document.querySelector('ytd-watch-flexy[video-id]');
  if (!shortId && flexy && flexy.getAttribute('video-id') !== videoId) return null;

  const owner = first(shortId ? SHORTS_OWNER : WATCH_OWNER);
  return subject('youtube', {
    username: visibleText(owner),
    content: null,
    profileLink: hrefOf(owner),
    metadata: { videoId },
  });
}
