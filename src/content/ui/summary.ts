/**
 * Page summary pill in the corner: "3 flagged · ↓". The arrow (and then j/k)
 * walks through flagged comments; hovering explains the page and its author.
 * Closing it hides it until the page reloads.
 */
import type { DetectionResult } from '../../types';
import { DETAILS_CSS, renderDetails } from './details';
import { createHost, shadow } from './shadow';
import { hideTooltip, isTooltipPinned, showTooltip, tooltipAnchor } from './tooltip';

export const SUMMARY_ID = 'spambot-guard-badge';

const CSS = `
  .pill {
    display: flex; align-items: center; gap: 8px; padding: 8px 10px 8px 12px;
    border-radius: 40px; background: rgba(26, 26, 46, .92);
    backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
    box-shadow: 0 8px 32px rgba(0, 0, 0, .5), 0 0 0 1px rgba(255, 255, 255, .06);
    font: 600 12px/1.2 system-ui, -apple-system, 'Segoe UI', sans-serif; color: #cbd5e1;
    user-select: none;
  }
  .count.flagged { color: #fbbf24; }
  button { all: unset; cursor: pointer; padding: 2px 6px; border-radius: 10px; color: #94a3b8; }
  button:hover, button:focus-visible { color: #f1f5f9; background: rgba(255, 255, 255, .08); }
  .next { color: #fbbf24; }
  .keys { color: #64748b; font-weight: 500; }
  ${DETAILS_CSS}
`;

const HOST_STYLE = 'position:fixed!important;bottom:24px!important;right:24px!important;z-index:2147483646!important;margin:0!important;';
const HIGHLIGHT = '0 0 0 2px #fbbf24';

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

/** Scroll to the next (+1) or previous (−1) flagged comment and highlight it. */
export function jump(step: 1 | -1): void {
  const targets = summary?.targets.filter((t) => t.isConnected) ?? [];
  if (targets.length === 0) return;
  cursor = (cursor + step + targets.length) % targets.length;
  const target = targets[cursor]!;
  target.scrollIntoView({ block: 'center', behavior: 'smooth' });
  const previous = target.style.getPropertyValue('box-shadow');
  target.style.setProperty('box-shadow', HIGHLIGHT, 'important');
  setTimeout(() => target.style.setProperty('box-shadow', previous), 1_500);
}

function armKeys(): void {
  keysArmed = true;
  if (keysInstalled) return;
  keysInstalled = true;
  document.addEventListener(
    'keydown',
    (event) => {
      if (!keysArmed || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'Escape') {
        keysArmed = false;
        return paint();
      }
      if (event.key !== 'j' && event.key !== 'k') return;
      const t = event.target as HTMLElement | null;
      if (t?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      jump(event.key === 'j' ? 1 : -1);
    },
    true,
  );
}

function paint(): void {
  if (!host || !summary) return;
  const s = summary;
  const key = `${s.flagged}|${s.authors}|${keysArmed}|${JSON.stringify(s.subject?.flags)}|${s.subject?.trustScore}`;
  if (key === painted) return;
  painted = key;

  host.setAttribute('aria-label', `${s.flagged} flagged on this page`);
  const pill = el('div', 'pill', '');
  pill.append(el('span', '', '🛡️'), el('span', s.flagged > 0 ? 'count flagged' : 'count', `${s.flagged} flagged`));
  if (s.flagged > 0) {
    const next = el('button', 'next', '· ↓');
    next.title = 'Next flagged comment (then j / k)';
    next.addEventListener('click', () => {
      armKeys();
      paint();
      jump(1);
    });
    pill.append(next);
    if (keysArmed) pill.append(el('span', 'keys', 'j/k'));
  }
  const close = el('button', 'close', '×');
  close.setAttribute('aria-label', 'Hide the Spambot Guard summary on this page');
  close.addEventListener('click', () => {
    dismissed = true;
    keysArmed = false;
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
  if (!host) {
    host = createHost('div', CSS).host;
    host.id = SUMMARY_ID;
    host.setAttribute('role', 'status');
    host.style.cssText = HOST_STYLE;
  }
  paint();
  if (host.parentNode !== document.body) document.body.append(host);
}

export function removeSummary(): void {
  if (host && tooltipAnchor() === host) hideTooltip();
  host?.remove();
  painted = '';
  cursor = -1;
}
