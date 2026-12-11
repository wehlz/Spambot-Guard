import type { InlineScanRule, Platform } from './types';

export interface PlatformDefinition {
  displayName: string;
  /** Registrable hosts recognized in active-tab URLs. */
  hosts: string[];
  /** Narrow extension match patterns; also become manifest host permissions. */
  hostPermissions: string[];
  /** The one visible comments container watched for live updates. */
  commentsArea: string;
  /** Built-in comment adapters, tried in order. */
  commentRules: InlineScanRule[];
  /** Username nodes outside comment roots (page subject/profile). */
  usernameFallbacks: string[];
}

/** Single source of truth for every supported-site configuration touchpoint. */
export const PLATFORMS: Record<Platform, PlatformDefinition> = {
  youtube: {
    displayName: 'YouTube',
    hosts: ['youtube.com', 'youtu.be'],
    hostPermissions: ['*://*.youtube.com/*'],
    commentsArea: 'ytd-comments#comments',
    commentRules: [
      {
        // ytd-comment-renderer: the legacy DOM some logged-out sessions still get.
        root: 'ytd-comment-thread-renderer, ytd-comment-view-model, ytd-comment-renderer',
        username: '#author-text, a#author-text, #author-text span, h3 a[href*="/@"], a[href*="/@"]',
        content: '#content-text, yt-formatted-string#content-text',
        timestamp: '#published-time-text a, #published-time-text, .published-time-text a',
      },
    ],
    usernameFallbacks: ['#owner-name a', 'ytd-video-owner-renderer ytd-channel-name a', 'ytd-channel-name a', '#channel-name a'],
  },
  reddit: {
    displayName: 'Reddit',
    hosts: ['reddit.com'],
    hostPermissions: ['*://*.reddit.com/*'],
    commentsArea: 'shreddit-comment-tree, .commentarea',
    commentRules: [
      {
        root: 'shreddit-comment',
        username: 'a[href^="/user/"], a[href*="/user/"], [slot="commentMeta"] a, faceplate-tracker a',
        usernameAttr: 'author',
        content: '[slot="comment"], [id$="-comment-rtjson-content"], [id*="-post-rtjson-content"], .md',
        timestamp: 'time, faceplate-timeago',
      },
      { root: '.comment', username: 'a.author', content: '.usertext-body .md, .usertext-body', timestamp: 'time' },
      {
        root: '.Comment, [data-testid="comment"]',
        username: 'a.author, a[href*="/user/"]',
        content: '.md, [data-testid="comment"] p, .RichTextJSON-root',
        timestamp: 'time, a time',
      },
    ],
    usernameFallbacks: ['a.author'],
  },
  twitter: {
    displayName: 'X',
    hosts: ['twitter.com', 'x.com'],
    hostPermissions: ['*://*.twitter.com/*', '*://*.x.com/*'],
    commentsArea: '[data-testid="primaryColumn"]',
    commentRules: [
      {
        root: 'article[data-testid="tweet"]',
        // The first profile link shows the display name; its href is /handle.
        username: '[data-testid="User-Name"] a[href^="/"]',
        usernameFromHref: true,
        content: '[data-testid="tweetText"]',
        timestamp: 'time',
        authorHeader: '[data-testid="User-Name"]',
      },
    ],
    usernameFallbacks: ['[data-testid="User-Name"] a'],
  },
  tiktok: {
    displayName: 'TikTok',
    hosts: ['tiktok.com'],
    hostPermissions: ['*://*.tiktok.com/*'],
    commentsArea: '[class*="CommentListContainer"], [data-e2e="comment-list"]',
    commentRules: [
      {
        root: '[data-e2e="comment-item"], [class*="CommentItem"]',
        username: '[data-e2e="comment-username"], [data-e2e="comment-username-1"], a[href^="/@"]',
        content: '[data-e2e="comment-level-1"], [data-e2e="comment-text"]',
        timestamp: '[data-e2e="comment-time"], span[data-e2e*="time"]',
      },
    ],
    usernameFallbacks: ['[data-e2e="browse-username"]', '[data-e2e="channel-title"]'],
  },
  steam: {
    displayName: 'Steam',
    hosts: ['steamcommunity.com', 'steampowered.com'],
    hostPermissions: ['*://*.steamcommunity.com/*', '*://*.steampowered.com/*'],
    commentsArea: '.commentthread_area, #AppHubContent',
    commentRules: [
      {
        root: '.commentthread_comment, .commentthread_comment_container',
        username: '.commentthread_author_link, a.commentthread_author_link',
        content: '.commentthread_comment_text, .commenttext',
        timestamp: '.commentthread_comment_timestamp, .comment_date',
      },
    ],
    usernameFallbacks: ['.profile_actual_name', '.actual_persona_name'],
  },
};

export const PLATFORM_IDS = Object.keys(PLATFORMS) as Platform[];
