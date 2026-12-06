/**
 * Comment scanner: finds every comment on the page and extracts author,
 * text, timestamp and reply position. Entries are cached per comment
 * element and dropped when a mutation touches that element, so a rescan
 * only reads comments that are new or changed.
 */
import { normalizeUsername, scoreComments } from '../../core';
import type { DetectionResult, ExtractedData, InlineScanRule } from '../../types';
import { isStaleNode, ownQuery, visibleText } from '../../utils/dom-helpers';
import { AUTHOR_HEADER as X_AUTHOR_HEADER, xHandle } from '../subject/twitter';
import { commentLinks } from './links';

/** Built-in comment rules per platform, tried in order after any remote hotfix rules. */
export const COMMENT_SCAN_RULES: Record<string, InlineScanRule[]> = {
  youtube: [
    {
      // ytd-comment-renderer: the legacy DOM some logged-out sessions still get.
      root: 'ytd-comment-thread-renderer, ytd-comment-view-model, ytd-comment-renderer',
      username: '#author-text, a#author-text, #author-text span, h3 a[href*="/@"], a[href*="/@"]',
      content: '#content-text, yt-formatted-string#content-text',
      timestamp: '#published-time-text a, #published-time-text, .published-time-text a',
    },
  ],
  reddit: [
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
  twitter: [
    {
      root: 'article[data-testid="tweet"]',
      // The first profile link shows the display name; its href is /handle.
      username: '[data-testid="User-Name"] a[href^="/"]',
      usernameFromHref: true,
      content: '[data-testid="tweetText"]',
      timestamp: 'time',
      authorHeader: X_AUTHOR_HEADER,
    },
  ],
  tiktok: [
    {
      root: '[data-e2e="comment-item"], [class*="CommentItem"]',
      username: '[data-e2e="comment-username"], [data-e2e="comment-username-1"], a[href^="/@"]',
      content: '[data-e2e="comment-level-1"], [data-e2e="comment-text"]',
      timestamp: '[data-e2e="comment-time"], span[data-e2e*="time"]',
    },
  ],
  steam: [
    {
      root: '.commentthread_comment, .commentthread_comment_container',
      username: '.commentthread_author_link, a.commentthread_author_link',
      content: '.commentthread_comment_text, .commenttext',
      timestamp: '.commentthread_comment_timestamp, .comment_date',
    },
  ],
};

/** Username nodes outside comment roots (video owner, profile name). */
export const USERNAME_FALLBACKS: Record<string, string[]> = {
  youtube: ['#owner-name a', 'ytd-video-owner-renderer ytd-channel-name a', 'ytd-channel-name a', '#channel-name a'],
  reddit: ['a.author'],
  twitter: ['[data-testid="User-Name"] a'],
  tiktok: ['[data-e2e="browse-username"]', '[data-e2e="channel-title"]'],
  steam: ['.profile_actual_name', '.actual_persona_name'],
};

/** Guards against pathological pages; real threads are scanned in full. */
const SAFETY_LIMIT = 5_000;

let remoteRules: InlineScanRule[] = [];
let remoteFallbacks: string[] = [];

/**
 * Remote hotfix rules for the current platform. They run before the
 * built-ins, so a bad push can add a rule but never remove a working one.
 * Both arrive validated (src/core/config.ts).
 */
export function setInlineScanOverrides(rules: InlineScanRule[] = [], fallbacks: string[] = []): void {
  remoteRules = rules;
  remoteFallbacks = fallbacks;
  resetScan();
}

/** Drop every cached entry (new page, new rules). */
export function resetScan(): void {
  entries = new WeakMap();
}

export function usernameFallbacks(platform: string): string[] {
  return [...remoteFallbacks, ...(USERNAME_FALLBACKS[platform] ?? [])];
}

export interface ScanEntry {
  data: ExtractedData;
  /** Element the badge goes after. */
  anchor: HTMLElement;
  /** The comment element itself (for collapse / jump-to). */
  root: HTMLElement;
  /**
   * No inline username element was found and `anchor` is the comment root:
   * the badge must be re-anchored to an inline element, or it would render
   * between stacked comments.
   */
  anchorIsRoot: boolean;
}

export interface PageScanResult {
  entries: ScanEntry[];
  /** Scanned comments (several per user allowed). */
  comments: ExtractedData[];
  /** Comments + page subject, for coordination. */
  batch: ExtractedData[];
  /** Normalized username → worst result, for badges. */
  map: Map<string, DetectionResult>;
}

/** Cached entry per comment element; `null` = scanned, not usable. */
let entries = new WeakMap<Element, ScanEntry | null>();

/** Every comment container gets a page-local id: reply structure and scan bookkeeping. */
const SCANNED_ATTR = 'data-spambot-guard-scanned';
let nextCommentId = 1;

/** Forget cached entries for the comments containing these mutated nodes. */
export function invalidateScan(nodes: Iterable<Node>): void {
  for (const node of nodes) {
    let el: Element | null = node instanceof Element ? node : node.parentElement;
    for (; el; el = el.parentElement) {
      if (el.hasAttribute(SCANNED_ATTR)) entries.delete(el);
    }
  }
}

/** Visible comments, in DOM order. Never throws. */
export function scanPage(platform: string): ScanEntry[] {
  const out: ScanEntry[] = [];
  const url = location.href;
  for (const rule of [...remoteRules, ...(COMMENT_SCAN_RULES[platform] ?? [])]) {
    let roots: NodeListOf<Element>;
    try {
      roots = document.querySelectorAll(rule.root);
    } catch {
      continue;
    }
    // Nested roots (YouTube's thread renderer and its own view-model) share
    // a content node; each comment counts once.
    const seenContent = new Set<Element>();
    for (const root of roots) {
      if (out.length >= SAFETY_LIMIT) break;
      // Comments of a page the user left (YouTube keeps it hidden) are not this page's.
      if (isStaleNode(root, platform)) continue;
      let entry = entries.get(root);
      if (entry === undefined || (entry && !entry.anchor.isConnected)) {
        entry = readComment(root, rule, platform, url);
        entries.set(root, entry);
      }
      if (!entry) continue;
      const content = ownQuery(root, rule.content, rule.authorHeader);
      if (content) {
        if (seenContent.has(content)) continue;
        seenContent.add(content);
      }
      out.push(entry);
    }
    // The first rule that finds comments wins (legacy rules overlap).
    if (out.length > 0) break;
  }
  return out;
}

function readComment(root: Element, rule: InlineScanRule, platform: string, url: string): ScanEntry | null {
  if (!(root instanceof HTMLElement)) return null;
  const usernameEl = ownQuery(root, rule.username, rule.authorHeader);
  let username = rule.usernameFromHref
    ? normalizeUsername(xHandle(usernameEl?.getAttribute('href')))
    : normalizeUsername(visibleText(usernameEl));
  if (!username && rule.usernameAttr) username = normalizeUsername(root.getAttribute(rule.usernameAttr));
  // Empty or implausibly long: a selector grabbed the wrong node.
  if (!username || username.length > 40) return null;

  const contentEl = ownQuery(root, rule.content, rule.authorHeader);
  const links = commentLinks(contentEl);
  const timeEl = rule.timestamp ? ownQuery(root, rule.timestamp, rule.authorHeader) : null;
  const { commentId, parentId, threadId } = threadPosition(root, rule.root);
  const anchor = usernameEl instanceof HTMLElement ? usernameEl : root;
  return {
    anchor,
    root,
    anchorIsRoot: anchor === root,
    data: {
      username,
      content: visibleText(contentEl),
      ...(links ? { links } : {}),
      platform,
      url,
      timestamp: timeEl?.getAttribute('datetime') || timeEl?.getAttribute('title') || visibleText(timeEl) || undefined,
      commentId,
      ...(parentId ? { parentId } : {}),
      threadId,
    },
  };
}

function commentIdFor(el: Element): string {
  let id = el.getAttribute(SCANNED_ATTR);
  if (!id) {
    id = `c${nextCommentId++}`;
    el.setAttribute(SCANNED_ATTR, id);
  }
  return id;
}

/**
 * Reply structure from DOM nesting: the parent is the nearest enclosing
 * comment, the thread is the outermost one.
 */
function threadPosition(root: Element, rootSelector: string): { commentId: string; parentId?: string; threadId: string } {
  const commentId = commentIdFor(root);
  const parent = root.parentElement?.closest(rootSelector) ?? null;
  let outermost: Element = root;
  for (let up = parent; up; up = up.parentElement?.closest(rootSelector) ?? null) outermost = up;
  return { commentId, parentId: parent ? commentIdFor(parent) : undefined, threadId: commentIdFor(outermost) };
}

/** Scan, score every comment, and keep the page subject in the batch. */
export function buildPageData(platform: string, primary?: DetectionResult | null): PageScanResult {
  const found = scanPage(platform);
  const comments = found.map((e) => e.data);
  return {
    entries: found,
    comments,
    batch: primary?.data ? [...comments, primary.data] : comments,
    map: scoreComments(comments, primary),
  };
}
