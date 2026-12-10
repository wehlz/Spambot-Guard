/**
 * Inline badges next to usernames, reconciled in place on every scan:
 * existing badges are updated, new comments get one, and badges whose
 * comment is gone are removed. Nothing is cleared wholesale, so infinite
 * scroll never flickers and a hovered badge keeps its tooltip.
 */
import { normalizeUsername } from '../../core';
import type { ContextLabel, DetectionResult } from '../../types';
import { isStaleNode, visibleText } from '../../utils/dom-helpers';
import { CLEAR_TOOLTIP_TEXT, contextText, isClearResult, isFlagged, renderDetails } from './details';
import { icon } from './icons';
import { AUTHOR_HEADER, badgeSlot, type BadgeSlot } from './placement';
import { usernameFallbacks, type PageScanResult } from './scan';
import { createHost, shadow } from './shadow';
import { adoptFont, THEME_CSS } from './theme';
import { hideTooltip, isTooltipPinned, showTooltip, showTooltipSoon, tooltipAnchor } from './tooltip';

export const BADGE_TAG = 'sg-badge';
const BADGE_ATTR = 'data-spambot-guard-inline';
const BADGE = `${BADGE_TAG}[${BADGE_ATTR}]`;

/**
 * Yellow / red tints only for flagged accounts; low and clear stay neutral
 * so no badge ever reads as a green vouch.
 */
const CSS = `
  ${THEME_CSS}
  :host { cursor: pointer; font-size: 11px; font-weight: 600; line-height: 1; user-select: none; white-space: nowrap; border-radius: 999px; outline: none; }
  :host(:focus-visible) { box-shadow: 0 0 0 2px var(--sg-accent); }
  .score, .context { display: inline-flex; align-items: center; gap: 3px; box-sizing: border-box; height: 18px; padding: 0 7px; border-radius: 999px; vertical-align: middle; transition: filter .15s ease; }
  .score { font-variant-numeric: tabular-nums; }
  :host([data-level="high"]) .score { background: var(--sg-high-bg); color: var(--sg-high-fg); }
  :host([data-level="medium"]) .score { background: var(--sg-med-bg); color: var(--sg-med-fg); }
  :host([data-level="low"]) .score, :host([data-level="clear"]) .score { color: var(--sg-neutral-fg); border: 1px solid var(--sg-neutral-border); }
  :host([data-level="clear"]) .score { padding: 0 4px; }
  :host(:hover) .score { filter: var(--sg-hover); }
  .context { margin-left: 4px; font-weight: 500; background: var(--sg-subtle); border: 1px solid var(--sg-border); color: var(--sg-muted); }
`;

/**
 * On the host itself: page CSS outranks :host rules, inline !important does
 * not. Every badge, on every site and placement path, keeps a 6px gap from
 * the text before it.
 */
const HOST_STYLE =
  'display:inline-block!important;margin:0 0 0 6px!important;vertical-align:middle!important;white-space:nowrap!important;flex:none!important;position:relative!important;z-index:10!important;';

const results = new WeakMap<HTMLElement, DetectionResult>();
const painted = new WeakMap<HTMLElement, string>();

let showSourceContext = true;
let flaggedOnly = false;
let accountAction: ((choice: 'trust' | 'hide', result: DetectionResult) => void) | undefined;

export function setBadgeOptions(options: { showSourceContext: boolean; density: 'flagged' | 'all' }): void {
  showSourceContext = options.showSourceContext;
  flaggedOnly = options.density === 'flagged';
}

export function setAccountActionHandler(handler?: (choice: 'trust' | 'hide', result: DetectionResult) => void): void {
  accountAction = handler;
}

const contextOf = (r: DetectionResult): ContextLabel[] => (showSourceContext ? (r.contextLabels ?? []) : []);

const signature = (r: DetectionResult) =>
  `${r.trustScore}|${r.flags.join(',')}|${r.recommendation}|${contextOf(r).map((l) => `${l.kind}:${l.source}`).join(',')}`;

const details = (badge: HTMLElement) => {
  const result = results.get(badge)!;
  return renderDetails(result, {
    showSourceContext,
    ...(accountAction && isFlagged(result) ? {
      actions: {
        trust: () => {
          hideTooltip();
          accountAction?.('trust', result);
        },
        hide: () => {
          hideTooltip();
          accountAction?.('hide', result);
        },
      },
    } : {}),
  });
};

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
  if (clear) score.append(icon('check', 10));
  else score.textContent = String(result.trustScore);
  const parts: Node[] = [score];
  if (labels.length > 0) {
    const pill = document.createElement('span');
    pill.className = 'context';
    pill.dataset.sgPart = 'context';
    pill.append(icon('info', 10), contextText(labels));
    parts.push(pill);
  }
  const root = shadow(badge)!;
  root.querySelectorAll('[data-sg-part]').forEach((n) => n.remove());
  root.append(...parts);

  if (tooltipAnchor() === badge) showTooltip(badge, details(badge), isTooltipPinned());
}

function createBadge(result: DetectionResult): HTMLElement {
  const { host } = createHost(BADGE_TAG, CSS);
  // A button, not a live region: inserting badges must not flood screen readers.
  host.setAttribute('role', 'button');
  host.tabIndex = 0;
  host.style.cssText = HOST_STYLE;
  paint(host, result);
  host.addEventListener('mouseenter', () => {
    if (!isTooltipPinned()) showTooltipSoon(host, () => details(host));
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

function togglePinned(badge: HTMLElement): void {
  if (isTooltipPinned() && tooltipAnchor() === badge) hideTooltip();
  else showTooltip(badge, details(badge), true);
}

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
        const inTooltip = event.target instanceof Element && event.target.closest('#spambot-guard-tooltip');
        if (isTooltipPinned() && !inTooltip) hideTooltip();
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      togglePinned(badge);
    },
    true,
  );
  // Enter / Space on a focused badge pins its tooltip (Escape closes it).
  addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const badge = badgeFrom(event.target);
      if (!badge) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      togglePinned(badge);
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

/**
 * The badge already in this slot: in the X author header (one per header;
 * a quoted post has its own), or right at the slot.
 */
function existingBadge({ el, mode }: BadgeSlot): HTMLElement | null {
  const inHeader = el.closest(AUTHOR_HEADER)?.querySelector(BADGE);
  if (inHeader) return inHeader as HTMLElement;
  if (mode === 'append') return el.querySelector(`:scope > ${BADGE}`);
  const next = el.nextElementSibling;
  if (next?.matches(BADGE)) return next as HTMLElement;
  return el.parentElement?.querySelector(`:scope > ${BADGE}`) ?? null;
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

/** Place or update the badge at `slot`; true when one was inserted. */
function upsert(slot: BadgeSlot, result: DetectionResult, touched: Set<HTMLElement>): boolean {
  if (flaggedOnly && !isFlagged(result)) return false;
  let existing = existingBadge(slot);
  // A badge some other copy of the script drew (no shadow root we own): replace it.
  if (existing && !shadow(existing)) {
    existing.remove();
    existing = null;
  }
  if (existing) {
    // The gap is part of the contract: restore it if a page script rewrote our style.
    if (existing.style.getPropertyValue('margin-left') !== '6px') {
      existing.style.cssText = HOST_STYLE;
      adoptFont(existing, existing);
    }
    if (!touched.has(existing)) paint(existing, result);
    touched.add(existing);
    return false;
  }
  const badge = createBadge(result);
  if (slot.mode === 'append') slot.el.append(badge);
  else slot.el.after(badge);
  // X's name row has no font of its own (browser serif): use the comment's.
  adoptFont(badge, badge);
  touched.add(badge);
  return true;
}

/** Reconcile the page's badges with a scan; returns how many were inserted. */
export function renderInlineBadges(page: PageScanResult): number {
  const touched = new Set<HTMLElement>();
  const slots = new Set<HTMLElement>();
  let inserted = 0;
  const platform = page.comments[0]?.platform ?? page.batch[0]?.platform ?? '';

  for (const entry of page.entries) {
    const result = page.map.get(normalizeUsername(entry.data.username));
    const target = entry.anchorIsRoot ? inlineAnchor(entry.anchor) : entry.anchor;
    if (!result || !target?.isConnected) continue;
    const slot = badgeSlot(platform, target, entry.root);
    if (slots.has(slot.el)) continue;
    slots.add(slot.el);
    if (upsert(slot, result, touched)) inserted += 1;
  }

  for (const selector of usernameFallbacks(platform)) {
    let nodes: NodeListOf<Element>;
    try {
      nodes = document.querySelectorAll(selector);
    } catch {
      continue;
    }
    for (const node of nodes) {
      if (isStaleNode(node, platform)) continue;
      const result = page.map.get(normalizeUsername(visibleText(node)));
      if (result && node instanceof HTMLElement && upsert(badgeSlot(platform, node), result, touched)) inserted += 1;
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
