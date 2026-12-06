/**
 * Inline badges next to usernames, reconciled in place on every scan:
 * existing badges are updated, new comments get one, and badges whose
 * comment is gone are removed. Nothing is cleared wholesale, so infinite
 * scroll never flickers and a hovered badge keeps its tooltip.
 */
import { normalizeUsername } from '../../core';
import type { ContextLabel, DetectionResult } from '../../types';
import { visibleText } from '../../utils/dom-helpers';
import { CLEAR_BADGE_TEXT, CLEAR_TOOLTIP_TEXT, contextText, isClearResult, isFlagged, renderDetails } from './details';
import { usernameFallbacks, type PageScanResult } from './scan';
import { createHost, shadow } from './shadow';
import { hideTooltip, isTooltipPinned, showTooltip, tooltipAnchor } from './tooltip';

export const BADGE_TAG = 'sg-badge';
const BADGE_ATTR = 'data-spambot-guard-inline';
const BADGE = `${BADGE_TAG}[${BADGE_ATTR}]`;

/**
 * Author headers that hold several links to the same account (X: display
 * name + @handle). Each header gets one badge; a quoted post has its own.
 */
const AUTHOR_HEADER = '[data-testid="User-Name"], [data-testid="UserName"]';

const CSS = `
  :host { cursor: pointer; font: 600 10px/1.6 system-ui, -apple-system, 'Segoe UI', sans-serif; letter-spacing: .01em; user-select: none; white-space: nowrap; }
  .score { display: inline-block; padding: 1px 8px; border-radius: 12px; color: #fff; font-weight: 700; font-variant-numeric: tabular-nums; transition: transform .15s ease; }
  :host([data-level="low"]) .score { background: #22c55e; box-shadow: 0 2px 6px #22c55e40; }
  :host([data-level="medium"]) .score { background: #eab308; box-shadow: 0 2px 6px #eab30840; }
  :host([data-level="high"]) .score { background: #ef4444; box-shadow: 0 2px 6px #ef444440; }
  :host([data-level="clear"]) .score { padding: 0 5px; background: none; color: #94a3b8; border: 1px solid rgba(148, 163, 184, .45); font-weight: 600; }
  :host(:hover) .score { transform: scale(1.15); }
  .context { display: inline-block; margin-left: 4px; padding: 0 6px; border-radius: 12px; background: rgba(100, 116, 139, .16); border: 1px solid rgba(100, 116, 139, .35); color: #64748b; }
`;

/** On the host itself: page CSS outranks :host rules, inline !important does not. */
const HOST_STYLE = 'display:inline-block!important;margin:0 0 0 6px!important;vertical-align:middle!important;position:relative!important;z-index:10!important;';

const results = new WeakMap<HTMLElement, DetectionResult>();
const painted = new WeakMap<HTMLElement, string>();

let showSourceContext = true;
let flaggedOnly = false;

export function setBadgeOptions(options: { showSourceContext: boolean; density: 'flagged' | 'all' }): void {
  showSourceContext = options.showSourceContext;
  flaggedOnly = options.density === 'flagged';
}

const contextOf = (r: DetectionResult): ContextLabel[] => (showSourceContext ? (r.contextLabels ?? []) : []);

const signature = (r: DetectionResult) =>
  `${r.trustScore}|${r.flags.join(',')}|${r.recommendation}|${contextOf(r).map((l) => `${l.kind}:${l.source}`).join(',')}`;

const details = (badge: HTMLElement) => renderDetails(results.get(badge)!, { showSourceContext });

function paint(badge: HTMLElement, result: DetectionResult): void {
  results.set(badge, result);
  const sig = signature(result);
  if (painted.get(badge) === sig) return;
  painted.set(badge, sig);

  const clear = isClearResult(result);
  const labels = contextOf(result);
  const contextAria = labels.length > 0 ? `; source context: ${labels.map((l) => l.label).join(', ')}` : '';
  badge.setAttribute(BADGE_ATTR, clear ? 'clear' : String(result.trustScore));
  badge.dataset.level = clear ? 'clear' : result.suspicionLevel;
  badge.setAttribute(
    'aria-label',
    `${clear ? CLEAR_TOOLTIP_TEXT : `Trust score ${result.trustScore}, ${result.suspicionLevel} suspicion`}${contextAria}`,
  );

  const score = document.createElement('span');
  score.className = 'score';
  score.dataset.sgPart = 'score';
  score.textContent = clear ? CLEAR_BADGE_TEXT : String(result.trustScore);
  const parts: Node[] = [score];
  if (labels.length > 0) {
    const pill = document.createElement('span');
    pill.className = 'context';
    pill.dataset.sgPart = 'context';
    pill.textContent = contextText(labels);
    parts.push(pill);
  }
  const root = shadow(badge)!;
  root.querySelectorAll('[data-sg-part]').forEach((n) => n.remove());
  root.append(...parts);

  if (tooltipAnchor() === badge) showTooltip(badge, details(badge), isTooltipPinned());
}

function createBadge(result: DetectionResult): HTMLElement {
  const { host } = createHost(BADGE_TAG, CSS);
  host.setAttribute('role', 'status');
  host.style.cssText = HOST_STYLE;
  paint(host, result);
  host.addEventListener('mouseenter', () => {
    if (!isTooltipPinned()) showTooltip(host, details(host));
  });
  host.addEventListener('mouseleave', () => {
    if (!isTooltipPinned()) hideTooltip();
  });
  listenForClicks();
  return host;
}

const badgeFrom = (target: EventTarget | null): HTMLElement | null =>
  target instanceof Element ? (target.closest(BADGE) as HTMLElement | null) : null;

let clicksInstalled = false;

/**
 * One capture-phase listener per event type on window, the first stop of
 * every event: X's <article>, React roots and profile links never see a
 * badge click, so a click opens the tooltip instead of navigating.
 */
function listenForClicks(): void {
  if (clicksInstalled) return;
  clicksInstalled = true;
  addEventListener(
    'click',
    (event) => {
      const badge = badgeFrom(event.target);
      if (!badge) {
        if (isTooltipPinned()) hideTooltip();
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      if (isTooltipPinned() && tooltipAnchor() === badge) hideTooltip();
      else showTooltip(badge, details(badge), true);
    },
    true,
  );
  for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'auxclick', 'dblclick']) {
    addEventListener(
      type,
      (event) => {
        if (!badgeFrom(event.target)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      true,
    );
  }
  for (const type of ['touchstart', 'touchend']) {
    addEventListener(type, (event) => badgeFrom(event.target) && event.stopImmediatePropagation(), {
      capture: true,
      passive: true,
    });
  }
}

/** The badge already in `anchor`'s author header, or right next to it. */
function existingBadge(anchor: Element): HTMLElement | null {
  const inHeader = anchor.closest(AUTHOR_HEADER)?.querySelector(BADGE);
  if (inHeader) return inHeader as HTMLElement;
  const next = anchor.nextElementSibling;
  if (next?.matches(BADGE)) return next as HTMLElement;
  return anchor.parentElement?.querySelector(`:scope > ${BADGE}`) ?? null;
}

/**
 * An inline element inside a comment root to anchor on when the username
 * came from an attribute. Meta-row elements first, so nested replies (light
 * DOM children on shreddit) don't steal it.
 */
function inlineAnchor(root: HTMLElement): HTMLElement | null {
  for (const selector of ['[slot="commentMeta"] a', '[slot="commentMeta"] span', '[slot="commentMeta"] faceplate-timeago', ':scope > * time', 'time', 'faceplate-timeago']) {
    const el = root.querySelector(selector);
    if (el instanceof HTMLElement) return el;
  }
  return null;
}

/** Place or update the badge after `target`; true when one was inserted. */
function upsert(target: HTMLElement, result: DetectionResult, touched: Set<HTMLElement>): boolean {
  if (flaggedOnly && !isFlagged(result)) return false;
  const existing = existingBadge(target);
  if (existing) {
    if (!touched.has(existing)) paint(existing, result);
    touched.add(existing);
    return false;
  }
  const badge = createBadge(result);
  target.after(badge);
  touched.add(badge);
  return true;
}

/** Reconcile the page's badges with a scan; returns how many were inserted. */
export function renderInlineBadges(page: PageScanResult): number {
  const touched = new Set<HTMLElement>();
  const anchors = new Set<HTMLElement>();
  let inserted = 0;

  for (const entry of page.entries) {
    const result = page.map.get(normalizeUsername(entry.data.username));
    const target = entry.anchorIsRoot ? inlineAnchor(entry.anchor) : entry.anchor;
    if (!result || !target?.isConnected || anchors.has(target)) continue;
    anchors.add(target);
    if (upsert(target, result, touched)) inserted += 1;
  }

  const platform = page.comments[0]?.platform ?? page.batch[0]?.platform ?? '';
  for (const selector of usernameFallbacks(platform)) {
    let nodes: NodeListOf<Element>;
    try {
      nodes = document.querySelectorAll(selector);
    } catch {
      continue;
    }
    for (const node of nodes) {
      const result = page.map.get(normalizeUsername(visibleText(node)));
      if (result && node instanceof HTMLElement && upsert(node, result, touched)) inserted += 1;
    }
  }

  for (const badge of document.querySelectorAll<HTMLElement>(BADGE)) {
    if (touched.has(badge)) continue;
    if (tooltipAnchor() === badge) hideTooltip();
    badge.remove();
  }
  return inserted;
}

export function clearInlineBadges(): void {
  document.querySelectorAll(BADGE).forEach((badge) => badge.remove());
  hideTooltip();
}
