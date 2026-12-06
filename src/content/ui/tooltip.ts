/**
 * One shared tooltip for every badge: a fixed-position portal on <body> at
 * the top z-index, so no overflow:hidden header or stacking context can clip
 * it. Hover shows it; a click pins it until the next click or Escape.
 */
import { createHost, shadow } from './shadow';
import { DETAILS_CSS } from './details';

export const TOOLTIP_ID = 'spambot-guard-tooltip';

const CSS = `
  .tip {
    box-sizing: border-box; min-width: 200px; max-width: 280px; padding: 14px 16px;
    border-radius: 12px; background: rgba(26, 26, 46, .96);
    backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
    box-shadow: 0 12px 40px rgba(0, 0, 0, .55), 0 0 0 1px rgba(255, 255, 255, .06);
    color: #e2e8f0; font: 12px/1.55 system-ui, -apple-system, 'Segoe UI', sans-serif;
    text-align: left; white-space: normal;
  }
  ${DETAILS_CSS}
`;

const HOST_STYLE =
  'position:fixed!important;z-index:2147483647!important;pointer-events:none!important;margin:0!important;display:block!important;';

let host: HTMLElement | null = null;
let anchor: HTMLElement | null = null;
let pinned = false;
let listening = false;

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
  host.style.cssText = HOST_STYLE;
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.append(content);
  const root = shadow(host)!;
  root.querySelector('.tip')?.remove();
  root.append(tip);
  if (host.parentNode !== document.body) document.body.append(host);
  anchor = target;
  pinned = pin;
  position();
  listen();
}

export function hideTooltip(): void {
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
}
