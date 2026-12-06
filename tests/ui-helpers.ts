import { vi } from 'vitest';
import { shadow } from '../src/content/ui/shadow';
import { renderSummary, SUMMARY_ID } from '../src/content/ui/summary';
import type { DetectionResult } from '../src/types';
import { HOVER_DELAY_MS, TOOLTIP_ID } from '../src/content/ui/tooltip';

export const BADGE = 'sg-badge[data-spambot-guard-inline]';

/** Rendered text inside one of our closed shadow roots (styles excluded). */
export function text(host: Element | null | undefined): string {
  const root = host ? shadow(host) : undefined;
  if (!root) return '';
  return [...root.childNodes].filter((n) => n.nodeName !== 'STYLE').map((n) => n.textContent ?? '').join('');
}

export const part = (host: Element, name: string) => shadow(host)?.querySelector(`[data-sg-part="${name}"]`) ?? null;
/** The neutral clear mark: a ✓ icon, no number. */
export function isClearMark(badge: Element): boolean {
  const score = part(badge, 'score');
  return !!score?.querySelector('svg') && score.textContent === '';
}
export const tooltipEl = () => document.getElementById(TOOLTIP_ID);
export const tooltipText = () => text(tooltipEl());
/** Pointer enters `el` and stays past the hover-intent delay. */
export function hover(el: Element): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  el.dispatchEvent(new Event('mouseenter'));
  vi.advanceTimersByTime(HOVER_DELAY_MS);
  vi.useRealTimers();
}
export const unhover = (el: Element) => el.dispatchEvent(new Event('mouseleave'));

/** Show `subject` as the page author in the summary pill; return the hover tooltip text. */
export function subjectTip(subject: DetectionResult, showSourceContext = true): string {
  renderSummary({ targets: [], flagged: 1, authors: 1, subject, showSourceContext });
  hover(shadow(document.getElementById(SUMMARY_ID)!)!.querySelector('.pill')!);
  return tooltipText();
}
