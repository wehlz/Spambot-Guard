/**
 * The explanation shown for one result, shared by the inline tooltip and the
 * page summary: score and level, flags, recommendation, what was checked,
 * source context, and the "signal, not a verdict" footer.
 */
import { HIGH_SUSPICION_LABEL, SIGNAL_DISCLAIMER, SOURCE_CONTEXT_NOTE, suspicionLevelFromTrust } from '../../core';
import type { ContextLabel, DetectionResult } from '../../types';

/** Unflagged accounts get a neutral mark, never a "100" that reads as a vouch. */
export const CLEAR_BADGE_TEXT = '✓';
export const CLEAR_TOOLTIP_TEXT = 'No scam or bot signals detected';

const COLORS = { low: '#22c55e', medium: '#eab308', high: '#ef4444' } as const;

export function scoreColor(trustScore: number): string {
  return COLORS[suspicionLevelFromTrust(trustScore)];
}

export const LEVEL_LABEL = { low: 'Low', medium: 'Caution', high: HIGH_SUSPICION_LABEL } as const;

/**
 * Nothing fired. (A flagless result below 70 is not possible from the
 * scorer; the check keeps a number on anything that isn't clearly clean.)
 */
export function isClearResult(result: DetectionResult): boolean {
  return result.flags.length === 0 && result.trustScore >= 70;
}

/** Yellow or red: what "flagged" means for density, the summary and the toolbar count. */
export const isFlagged = (result: DetectionResult): boolean => result.trustScore < 70;

/** "Page: …" flags describe other accounts on the page, not this author. */
export const isPageFlag = (flag: string) => flag.startsWith('Page: ');

/** "Checks evaluated" lines for a clear result: why nothing fired. */
export function checkSummaryLines(result: DetectionResult): string[] {
  const s = result.checkSummary;
  if (!s) return [];
  const lines = [
    'Scam, contact-handoff & impersonation checks: 0 signals',
    s.links === 0 ? 'No links in post' : `${s.links} link${s.links === 1 ? '' : 's'} checked — no spoofed domains`,
  ];
  if (s.coordination === 'checked') {
    lines.push(`Checked across ${s.pageAuthors} authors — no coordination by this account`);
  } else if (s.coordination === 'too-few-authors') {
    lines.push(
      (s.pageAuthors ?? 0) <= 1
        ? 'Single author on page — swarm checks require 3+ accounts'
        : `Only ${s.pageAuthors} authors on page — swarm checks require 3+ accounts`,
    );
  } else if (s.coordination === 'off') {
    lines.push('Coordination checks are off (popup setting)');
  }
  if (s.emphaticFraming) lines.push('Emphatic/caps phrasing ignored — no multi-account coordination');
  return lines;
}

/** Context pill text: "ℹ️ State media · Satire". */
export function contextText(labels: ContextLabel[]): string {
  return `ℹ️ ${[...new Set(labels.map((l) => l.label))].join(' · ')}`;
}

export const DETAILS_CSS = `
  .row { display: flex; justify-content: space-between; gap: 12px; margin-bottom: 6px; }
  .row b { font-weight: 700; }
  .heading { color: #64748b; font-size: 10px; font-weight: 600; letter-spacing: .08em; margin: 8px 0 2px; }
  ul { margin: 0; padding-left: 14px; line-height: 1.65; }
  .flags { color: #fbbf24; }
  .muted { color: #94a3b8; }
  .more { color: #64748b; font-style: italic; }
  .rec { border-top: 1px solid rgba(255,255,255,.08); padding-top: 6px; margin-top: 4px; color: #94a3b8; }
  .note { color: #94a3b8; font-size: 10px; margin-top: 2px; }
  .footer { margin-top: 6px; color: #64748b; font-size: 10px; font-style: italic; }
`;

const MAX_FLAGS = 6;

function el(tag: string, className: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function list(className: string, items: string[], max = items.length): HTMLElement {
  const ul = el('ul', className);
  for (const item of items.slice(0, max)) ul.append(el('li', '', item));
  if (items.length > max) ul.append(el('li', 'more', `+${items.length - max} more`));
  return ul;
}

export interface DetailsOptions {
  showSourceContext: boolean;
  /** Treat "Page: …" flags as page context, not as this author's (page summary). */
  pageContext?: boolean;
}

/** Text-only DOM (never innerHTML): usernames and comments are untrusted. */
export function renderDetails(result: DetectionResult, options: DetailsOptions): DocumentFragment {
  const out = document.createDocumentFragment();
  const own = options.pageContext ? result.flags.filter((f) => !isPageFlag(f)) : result.flags;
  const pageFlags = options.pageContext ? result.flags.filter(isPageFlag).map((f) => f.slice(6)) : [];

  if (isClearResult({ ...result, flags: own })) {
    out.append(el('div', 'muted', CLEAR_TOOLTIP_TEXT));
    const checks = checkSummaryLines(result);
    if (checks.length > 0) {
      out.append(el('div', 'heading', 'CHECKS EVALUATED'));
      out.append(list('muted', checks));
    }
  } else {
    const color = scoreColor(result.trustScore);
    const score = el('div', 'row');
    const value = el('b', '', String(result.trustScore));
    value.style.color = color;
    score.append(el('b', '', 'Trust Score'), value);
    const level = el('div', 'row');
    const levelValue = el('b', '', LEVEL_LABEL[result.suspicionLevel]);
    levelValue.style.color = color;
    level.append(el('span', '', 'Suspicion'), levelValue);
    out.append(score, level);
    if (own.length > 0) {
      out.append(el('div', 'heading', 'FLAGS'));
      out.append(list('flags', own, MAX_FLAGS));
    }
    out.append(el('div', 'rec', result.recommendation));
  }

  if (pageFlags.length > 0) {
    out.append(el('div', 'heading', 'ON THIS PAGE'));
    out.append(list('muted', pageFlags, 5));
  }

  const labels = options.showSourceContext ? (result.contextLabels ?? []) : [];
  if (labels.length > 0) {
    out.append(el('div', 'heading', 'SOURCE CONTEXT'));
    for (const l of labels) out.append(el('div', '', `ℹ️ ${l.detail}`));
    out.append(el('div', 'note', SOURCE_CONTEXT_NOTE));
  }

  out.append(el('div', 'footer', SIGNAL_DISCLAIMER));
  return out;
}
