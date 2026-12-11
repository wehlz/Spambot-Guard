/**
 * The explanation shown for one result, shared by the inline tooltip and the
 * page summary: score and level, flags, recommendation, what was checked,
 * source context, and the "signal, not a verdict" footer.
 */
import { HIGH_SUSPICION_LABEL, SCAM_FAMILY_FLAGS, SIGNAL_DISCLAIMER, SOURCE_CONTEXT_NOTE } from '../../core';
import type { ContextLabel, DetectionResult } from '../../types';
import { icon } from './icons';

/** Unflagged accounts get a neutral ✓ icon, never a "100" that reads as a vouch. */
export const CLEAR_TOOLTIP_TEXT = 'No scam or bot signals detected';
/** A trusted account's flags are hidden, not absent, so it never gets the clear text. */
export const TRUSTED_TEXT = 'Trusted by you. Its signals are hidden on this browser.';

/** Plain-language categories over flag prefixes, most severe first. */
const CATEGORIES: Array<[string, string[]]> = [
  ['Scam link', ['Lookalike', 'Disguised link', 'Coordinated domain push', 'Coordinated link sharing']],
  ['Crypto / money scam', ['Wallet drainer', 'Investment testimonial', 'Payout shill', 'Recovery scam', 'Repeated-advisor', 'Finance/crypto destination']],
  ['Impersonator', ['Creator impersonation', 'Creator lookalike', 'Fake support account']],
  ['Off-platform contact', ['Contact handoff', 'Link-in-bio lure', 'Fake giveaway handoff', 'Adult profile lure']],
  ['Bot swarm', ['Near-identical', 'Reply swarm', 'Cross-account vouching', 'Burst activity', 'Suspicious username clustering', 'Coordinated']],
];
const FALLBACK_CATEGORY = 'Bot-like account';
const MAX_CHIPS = 3;

/** The categories behind `flags`, in severity order. */
export function reasonChips(flags: string[]): string[] {
  const found = new Set(flags.map((f) => CATEGORIES.find(([, prefixes]) => prefixes.some((p) => f.startsWith(p)))?.[0] ?? FALLBACK_CATEGORY));
  return [...CATEGORIES.map(([name]) => name), FALLBACK_CATEGORY].filter((name) => found.has(name));
}

/** One-line verdict wording, always a likelihood. */
export function headline(result: DetectionResult, flags: string[]): string {
  if (isFlagged(result) && flags.some((f) => SCAM_FAMILY_FLAGS.some((p) => f.startsWith(p)))) return 'Likely scam';
  if (result.suspicionLevel === 'high') return HIGH_SUSPICION_LABEL;
  return result.suspicionLevel === 'medium' ? 'Worth a second look' : 'Minor signals only';
}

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
  } else if (s.coordination === 'timeline') {
    lines.push('Timeline, not a thread — swarm checks run on post pages');
  }
  if (s.emphaticFraming) lines.push('Emphatic/caps phrasing ignored — no multi-account coordination');
  return lines;
}

/** Context pill text (after its ℹ icon): "State media · Satire". */
export function contextText(labels: ContextLabel[]): string {
  return [...new Set(labels.map((l) => l.label))].join(' · ');
}

/** Tokens come from THEME_CSS, included by every root that uses these classes. */
export const DETAILS_CSS = `
  .row { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; margin-bottom: 6px; }
  .headline { font-size: 13px; font-weight: 600; }
  .chips { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 6px; }
  .chip { padding: 1px 7px; border-radius: 999px; font-size: 11px; font-weight: 600; background: var(--sg-subtle); color: var(--sg-muted); }
  .chips.high .chip { background: var(--sg-high-bg); color: var(--sg-high-fg); }
  .chips.medium .chip { background: var(--sg-med-bg); color: var(--sg-med-fg); }
  .heading { color: var(--sg-muted); font-size: 10px; font-weight: 600; letter-spacing: .05em; margin: 10px 0 2px; }
  ul { margin: 0; padding-left: 16px; line-height: 1.55; }
  .flags { color: var(--sg-text); }
  .muted, .more, .note, .footer { color: var(--sg-muted); }
  .more { font-style: italic; }
  .rec { border-top: 1px solid var(--sg-border); padding-top: 6px; margin-top: 6px; color: var(--sg-muted); }
  .note { font-size: 11px; margin-top: 2px; }
  .ctx { display: flex; gap: 6px; }
  .ctx svg { margin-top: 3px; color: var(--sg-muted); }
  .footer { margin-top: 8px; font-size: 11px; font-style: italic; }
  .actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 9px; padding-top: 8px; border-top: 1px solid var(--sg-border); }
  .actions button { all: unset; box-sizing: border-box; padding: 4px 8px; border: 1px solid var(--sg-border); border-radius: 999px;
    color: var(--sg-accent); font-size: 11px; font-weight: 600; cursor: pointer; }
  .actions button:hover { background: var(--sg-subtle); }
  .actions button:focus-visible { outline: 2px solid var(--sg-accent); outline-offset: 1px; }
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
  /** Local user agency, offered only on an account's pinned badge tooltip. */
  actions?: {
    trust(): void;
    hide(): void;
  };
}

/** Compact evidence text for folded bars and interaction warnings. */
export function evidenceSummary(result: DetectionResult, max = 2): string {
  const own = result.flags.filter((flag) => !isPageFlag(flag));
  return own.slice(0, max).join(' · ') || result.reason;
}

/** Text-only DOM (never innerHTML): usernames and comments are untrusted. */
export function renderDetails(result: DetectionResult, options: DetailsOptions): DocumentFragment {
  const out = document.createDocumentFragment();
  const own = options.pageContext ? result.flags.filter((f) => !isPageFlag(f)) : result.flags;
  const pageFlags = options.pageContext ? result.flags.filter(isPageFlag).map((f) => f.slice(6)) : [];

  if (isClearResult({ ...result, flags: own })) {
    out.append(el('div', 'muted', result.reason === TRUSTED_TEXT ? TRUSTED_TEXT : CLEAR_TOOLTIP_TEXT));
    const checks = checkSummaryLines(result);
    if (checks.length > 0) {
      out.append(el('div', 'heading', 'CHECKS EVALUATED'));
      out.append(list('muted', checks));
    }
  } else {
    // Chips say why an account is flagged: an unflagged one with minor
    // signals (digits in a name) must not wear a "Bot-like account" label.
    if (own.length > 0 && isFlagged(result)) {
      const chips = el('div', `chips ${result.suspicionLevel}`);
      for (const name of reasonChips(own).slice(0, MAX_CHIPS)) chips.append(el('span', 'chip', name));
      out.append(chips);
    }
    const head = el('div', 'row');
    head.append(el('span', 'headline', headline(result, own)), el('span', 'muted', `Trust ${result.trustScore}/100`));
    out.append(head);
    if (own.length > 0) {
      out.append(el('div', 'heading', 'MATCHED EVIDENCE (FLAGS)'));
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
    for (const l of labels) {
      const line = el('div', 'ctx');
      line.append(icon('info'), el('span', '', l.detail));
      out.append(line);
    }
    out.append(el('div', 'note', SOURCE_CONTEXT_NOTE));
  }

  if (options.actions && isFlagged(result)) {
    const actions = el('div', 'actions');
    const trust = el('button', '', 'Not a scam (trust account)') as HTMLButtonElement;
    trust.type = 'button';
    trust.addEventListener('click', (event) => {
      event.stopPropagation();
      options.actions!.trust();
    });
    const hide = el('button', '', 'Hide this account') as HTMLButtonElement;
    hide.type = 'button';
    hide.addEventListener('click', (event) => {
      event.stopPropagation();
      options.actions!.hide();
    });
    actions.append(trust, hide);
    out.append(actions);
  }

  out.append(el('div', 'footer', SIGNAL_DISCLAIMER));
  return out;
}
