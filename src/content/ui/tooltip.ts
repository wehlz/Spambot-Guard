/**
 * One shared tooltip for every badge: a fixed-position portal on <body> at
 * the top z-index, so no overflow:hidden header or stacking context can clip
 * it. Hover shows it; a click pins it until the next click or Escape.
 */
import { createHost, shadow } from './shadow';
import { DETAILS_CSS } from './details';
import { adoptFont, THEME_CSS, themeAt } from './theme';

export const TOOLTIP_ID = 'spambot-guard-tooltip';

const CSS = `
  ${THEME_CSS}
  .tip {
    box-sizing: border-box; min-width: 200px; max-width: 280px; padding: 12px 14px;
    border-radius: 12px; background: var(--sg-surface); border: 1px solid var(--sg-border);
    box-shadow: var(--sg-shadow); color: var(--sg-text);
    font-size: 12px; font-weight: 400; line-height: 1.5;
    text-align: left; white-space: normal;
  }
  ${DETAILS_CSS}
`;

const hostStyle = (interactive: boolean) =>
  `position:fixed!important;z-index:2147483647!important;pointer-events:${interactive ? 'auto' : 'none'}!important;margin:0!important;display:block!important;`;

let host: HTMLElement | null = null;
let anchor: HTMLElement | null = null;
let pinned = false;
let listening = false;
let pending: ReturnType<typeof setTimeout> | undefined;

/** Hover intent: sweeping the pointer across a thread doesn't flash tooltips. */
export const HOVER_DELAY_MS = 120;

export const tooltipAnchor = (): HTMLElement | null => anchor;
export const isTooltipPinned = (): boolean => pinned;

/** Show `content` next to `target` (replacing whatever was shown). */
export function showTooltip(target: HTMLElement, content: DocumentFragment, pin = false): void {
  if (!document.body) return;
  if (!host) {
    host = createHost('div', CSS).host;
    host.id = TOOLTIP_ID;
    host.setAttribute('role', 'tooltip');
  }
  cancelPendingTooltip();
  host.style.cssText = hostStyle(pin);
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.append(content);
  const root = shadow(host)!;
  root.querySelector('.tip')?.remove();
  root.append(tip);
  // Themed from the badge's own surroundings, not just <html> / <body>:
  // a white card over a dark thread is the one thing it must never be.
  host.setAttribute('data-theme', themeAt(target));
  adoptFont(host, target);
  if (host.parentNode !== document.body) document.body.append(host);
  anchor = target;
  pinned = pin;
  position();
  listen();
}

/** Show after the hover delay, unless the pointer leaves first. */
export function showTooltipSoon(target: HTMLElement, content: () => DocumentFragment): void {
  cancelPendingTooltip();
  pending = setTimeout(() => {
    pending = undefined;
    if (target.isConnected) showTooltip(target, content());
  }, HOVER_DELAY_MS);
}

export function cancelPendingTooltip(): void {
  clearTimeout(pending);
  pending = undefined;
}

export function hideTooltip(): void {
  cancelPendingTooltip();
  host?.remove();
  anchor = null;
  pinned = false;
}

/** Below the anchor, flipped above when it would leave the viewport, clamped to the edges. */
function position(): void {
  if (!host || !anchor) return;
  if (!anchor.isConnected) return hideTooltip();
  const margin = 8;
  const rect = anchor.getBoundingClientRect();
  const width = host.offsetWidth || 280;
  const height = host.offsetHeight || 180;
  const clamp = (v: number, max: number) => Math.min(Math.max(v, margin), Math.max(margin, max));
  let top = rect.bottom + 6;
  if (top + height > innerHeight - margin) top = rect.top - height - 6;
  host.style.setProperty('top', `${Math.round(clamp(top, innerHeight - height - margin))}px`, 'important');
  host.style.setProperty('left', `${Math.round(clamp(rect.left, innerWidth - width - margin))}px`, 'important');
}

function listen(): void {
  if (listening) return;
  listening = true;
  addEventListener('scroll', () => anchor && position(), { capture: true, passive: true });
  addEventListener('resize', () => anchor && position(), { passive: true });
  document.addEventListener('keydown', (e) => e.key === 'Escape' && anchor && hideTooltip(), true);
  // Never left behind over the page: switching tabs or windows closes it.
  document.addEventListener('visibilitychange', () => document.hidden && anchor && hideTooltip());
  addEventListener('blur', () => anchor && !pinned && hideTooltip());
}
