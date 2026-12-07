/**
 * Page summary pill in the corner: "3 flagged ↓", shown only while something
 * is flagged. The arrow (and then j/k) walks through flagged comments;
 * hovering explains the page and its author. Closing it hides it until the
 * page reloads.
 */
import type { DetectionResult } from '../../types';
import { DETAILS_CSS, renderDetails } from './details';
import { icon, type IconName } from './icons';
import { createHost, shadow } from './shadow';
import { adoptFont, currentTheme, THEME_CSS } from './theme';
import { hideTooltip, isTooltipPinned, showTooltip, tooltipAnchor } from './tooltip';

export const SUMMARY_ID = 'spambot-guard-badge';

const CSS = `
  ${THEME_CSS}
  .pill {
    display: flex; align-items: center; gap: 6px; padding: 4px 4px 4px 12px;
    border-radius: 999px; background: var(--sg-surface); border: 1px solid var(--sg-border);
    box-shadow: var(--sg-shadow); color: var(--sg-text);
    font-size: 12px; font-weight: 600; line-height: 1.2; user-select: none;
  }
  .shield { color: var(--sg-med-fg); }
  button { all: unset; display: inline-flex; cursor: pointer; padding: 5px; border-radius: 999px; color: var(--sg-muted); }
  button:hover { color: var(--sg-text); background: var(--sg-subtle); }
  button:focus-visible { color: var(--sg-text); background: var(--sg-subtle); outline: 2px solid var(--sg-accent); outline-offset: -2px; }
  .next { color: var(--sg-text); }
  .keys { color: var(--sg-muted); font-size: 11px; font-weight: 500; }
  ${DETAILS_CSS}
`;

const HOST_STYLE = 'position:fixed!important;bottom:24px!important;right:24px!important;z-index:2147483646!important;margin:0!important;';
const HIGHLIGHT = '0 0 0 2px #fbbf24';
const HIGHLIGHT_MS = 1_500;

export interface PageSummary {
  /** Flagged comments in page order (jump targets). */
  targets: HTMLElement[];
  /** Flagged accounts. */
  flagged: number;
  authors: number;
  /** The page subject (channel, post author), if any. */
  subject: DetectionResult | null;
  showSourceContext: boolean;
}

let host: HTMLElement | null = null;
let dismissed = false;
let summary: PageSummary | null = null;
let painted = '';
let cursor = -1;
/** j/k are the page's own shortcuts on YouTube and X; they're ours only after the user asks. */
let keysArmed = false;
let keysInstalled = false;
/** The comment currently ringed, and its own box-shadow to put back. */
let lit: { target: HTMLElement; value: string; priority: string; timer: ReturnType<typeof setTimeout> } | null = null;

function el(tag: string, className: string, text: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function details(s: PageSummary): DocumentFragment {
  const out = document.createDocumentFragment();
  out.append(el('div', 'heading', 'THIS PAGE'), el('div', '', `${s.authors} authors checked · ${s.flagged} flagged`));
  if (s.flagged > 0) out.append(el('div', 'muted', 'Click ↓ for the next flagged comment, then j / k.'));
  if (s.subject) {
    out.append(el('div', 'heading', 'PAGE AUTHOR'));
    out.append(renderDetails(s.subject, { showSourceContext: s.showSourceContext, pageContext: true }));
  }
  return out;
}

function unlight(): void {
  if (!lit) return;
  const { target, value, priority, timer } = lit;
  lit = null;
  clearTimeout(timer);
  if (value) target.style.setProperty('box-shadow', value, priority);
  else target.style.removeProperty('box-shadow');
}

/** One ring at a time: the previous one is restored first, so it can't stick. */
function highlight(target: HTMLElement): void {
  unlight();
  const value = target.style.getPropertyValue('box-shadow');
  const priority = target.style.getPropertyPriority('box-shadow');
  target.style.setProperty('box-shadow', HIGHLIGHT, 'important');
  lit = { target, value, priority, timer: setTimeout(unlight, HIGHLIGHT_MS) };
}

const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** Scroll to the next (+1) or previous (−1) flagged comment and highlight it. */
export function jump(step: 1 | -1): void {
  const targets = summary?.targets.filter((t) => t.isConnected) ?? [];
  if (targets.length === 0) return;
  cursor = (cursor + step + targets.length) % targets.length;
  const target = targets[cursor]!;
  target.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
  highlight(target);
}

function iconButton(className: string, name: IconName, label: string): HTMLElement {
  const button = el('button', className, '');
  button.setAttribute('aria-label', label);
  button.title = label;
  button.append(icon(name, 14));
  return button;
}

function onKey(event: KeyboardEvent): void {
  if (!keysArmed || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === 'Escape') {
    disarmKeys();
    return paint();
  }
  if (event.key !== 'j' && event.key !== 'k') return;
  // The real target, inside any shadow root: at document level `event.target`
  // is retargeted to the host (Reddit's <faceplate-search-input>), which is
  // neither an input nor contenteditable.
  const t = (event.composedPath?.()[0] ?? event.target) as HTMLElement | null;
  if (t?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '')) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  jump(event.key === 'j' ? 1 : -1);
}

function armKeys(): void {
  keysArmed = true;
  if (keysInstalled) return;
  keysInstalled = true;
  document.addEventListener('keydown', onKey, true);
}

/**
 * Give j / k back to the page (YouTube seek, X next post): on Escape, when
 * the pill closes or goes away, and on every navigation.
 */
export function disarmKeys(): void {
  keysArmed = false;
  if (!keysInstalled) return;
  keysInstalled = false;
  document.removeEventListener('keydown', onKey, true);
}

function paint(): void {
  if (!host || !summary) return;
  const s = summary;
  const key = `${s.flagged}|${s.authors}|${keysArmed}|${JSON.stringify(s.subject?.flags)}|${s.subject?.trustScore}`;
  if (key === painted) return;
  painted = key;

  host.setAttribute('aria-label', `${s.flagged} flagged on this page`);
  const pill = el('div', 'pill', '');
  const shield = el('span', 'shield', '');
  shield.append(icon('shield', 14));
  pill.append(shield, el('span', 'count', `${s.flagged} flagged`));
  const next = iconButton('next', 'next', 'Next flagged comment (then j / k)');
  next.addEventListener('click', () => {
    armKeys();
    paint();
    jump(1);
  });
  pill.append(next);
  if (keysArmed) pill.append(el('span', 'keys', 'j/k'));
  const close = iconButton('close', 'close', 'Hide the Spambot Guard summary on this page');
  close.addEventListener('click', () => {
    dismissed = true;
    removeSummary();
  });
  pill.append(close);
  pill.addEventListener('mouseenter', () => !isTooltipPinned() && showTooltip(host!, details(s)));
  pill.addEventListener('mouseleave', () => !isTooltipPinned() && hideTooltip());

  const root = shadow(host)!;
  root.querySelector('.pill')?.remove();
  root.append(pill);
  if (tooltipAnchor() === host) showTooltip(host, details(s), isTooltipPinned());
}

export function renderSummary(next: PageSummary): void {
  summary = next;
  if (dismissed || !document.body) return;
  // Nothing flagged: no pill (it would sit over miniplayers and chat drawers).
  if (next.flagged === 0) return removeSummary();
  if (!host) {
    host = createHost('div', CSS).host;
    host.id = SUMMARY_ID;
    host.setAttribute('role', 'status');
    host.style.cssText = HOST_STYLE;
  }
  paint();
  // Attached hosts follow theme changes via refreshTheme; a detached one catches up here.
  if (host.parentNode !== document.body) {
    host.setAttribute('data-theme', currentTheme());
    // The font of a scanned comment, not <body>'s (serif on X).
    adoptFont(host, document.querySelector('[data-spambot-guard-scanned]'));
    document.body.append(host);
  }
}

export function removeSummary(): void {
  disarmKeys();
  if (host && tooltipAnchor() === host) hideTooltip();
  host?.remove();
  unlight();
  painted = '';
  cursor = -1;
}
