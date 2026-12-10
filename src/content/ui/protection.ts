/**
 * Local interaction guardrails for comments the engine already flagged.
 * Link clicks get an explicit confirmation; copy is never prevented or
 * modified, only followed by a short notice. No new detection happens here.
 */
import { SCAM_FAMILY_FLAGS } from '../../core';
import type { DetectionResult } from '../../types';
import { evidenceSummary, isFlagged } from './details';
import { createHost } from './shadow';
import { THEME_CSS } from './theme';

export const PROTECTION_TAG = 'sg-protection';
export const COPY_NOTICE_TAG = 'sg-copy-notice';

export interface ProtectedComment {
  root: HTMLElement;
  result: DetectionResult;
}

const CSS = `
  ${THEME_CSS}
  :host { display: block; margin: 5px 0; }
  .row { display: flex; align-items: center; gap: 7px; min-height: 30px; box-sizing: border-box; padding: 5px 7px 5px 10px;
    border-radius: 9px; background: var(--sg-subtle); border: 1px solid var(--sg-border); color: var(--sg-text);
    font-size: 12px; line-height: 1.35; }
  .message { min-width: 0; flex: 1; }
  .message b { color: var(--sg-high-fg); font-weight: 600; }
  button { all: unset; flex: none; padding: 3px 8px; border-radius: 999px; color: var(--sg-accent); font-weight: 600; cursor: pointer; }
  button:hover { background: var(--sg-surface); }
  button:focus-visible { outline: 2px solid var(--sg-accent); outline-offset: 1px; }
  .notice { padding: 5px 9px; border-radius: 8px; background: var(--sg-subtle); border-left: 3px solid var(--sg-med-fg);
    color: var(--sg-muted); font-size: 11px; line-height: 1.35; }
`;

const protectedComments = new Map<HTMLElement, DetectionResult>();
const confirmations = new Map<HTMLElement, HTMLElement>();
const notices = new Map<HTMLElement, { host: HTMLElement; timer: ReturnType<typeof setTimeout> }>();
const bypassOnce = new WeakSet<HTMLAnchorElement>();
let listening = false;

interface InlineStyle {
  outline: [string, string];
  outlineOffset: [string, string];
}
const highlighted = new Map<HTMLElement, InlineStyle>();

const stylePair = (el: HTMLElement, name: string): [string, string] => [
  el.style.getPropertyValue(name),
  el.style.getPropertyPriority(name),
];

function restoreHighlight(link: HTMLElement): void {
  const before = highlighted.get(link);
  if (!before) return;
  for (const [name, pair] of Object.entries(before)) {
    const cssName = name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    const [value, priority] = pair as [string, string];
    if (value) link.style.setProperty(cssName, value, priority);
    else link.style.removeProperty(cssName);
  }
  link.removeAttribute('data-spambot-guard-evidence');
  highlighted.delete(link);
}

/** Link cues are safe to highlight with inline styles: no host text or DOM structure changes. */
function syncHighlights(): void {
  const wanted = new Set<HTMLElement>();
  for (const root of protectedComments.keys()) {
    for (const link of root.querySelectorAll<HTMLElement>('a[href]')) {
      wanted.add(link);
      if (highlighted.has(link)) continue;
      highlighted.set(link, {
        outline: stylePair(link, 'outline'),
        outlineOffset: stylePair(link, 'outline-offset'),
      });
      link.style.setProperty('outline', '2px solid rgba(245, 158, 11, .28)', 'important');
      link.style.setProperty('outline-offset', '1px', 'important');
      link.setAttribute('data-spambot-guard-evidence', '');
    }
  }
  for (const link of [...highlighted.keys()]) if (!wanted.has(link) || !link.isConnected) restoreHighlight(link);
}

export function protectsLinks(result: DetectionResult): boolean {
  if (!isFlagged(result)) return false;
  return result.suspicionLevel === 'high' || result.flags.some((flag) => SCAM_FAMILY_FLAGS.some((family) => flag.startsWith(family)));
}

function hostOf(href: string): string {
  try {
    return new URL(href, location.href).hostname || href;
  } catch {
    return href;
  }
}

/** Concise, destination-specific copy for the confirmation bar. */
export function linkRisk(result: DetectionResult, href: string): string {
  const destination = hostOf(href);
  const disguised = result.flags.find((flag) => flag.startsWith('Disguised link'))?.match(/shows ([^,]+), opens ([^)]+)/);
  if (disguised) return `Link text says ${disguised[1]}, but the real destination is ${disguised[2]}.`;
  const lookalike = result.flags.find((flag) => flag.startsWith('Lookalike'))?.match(/\(([^)]+)\)/);
  if (lookalike) return `Possible lookalike domain: ${lookalike[1]}. Real destination: ${destination}.`;
  if (result.flags.some((flag) => /Contact handoff|Link-in-bio|giveaway|Adult profile lure/.test(flag))) {
    return `Off-platform lure in a flagged comment. Destination: ${destination}.`;
  }
  return `Link inside a high-risk flagged comment. Destination: ${destination}.`;
}

function entryFor(node: Node | null): [HTMLElement, DetectionResult] | undefined {
  if (!node) return undefined;
  for (const entry of protectedComments) if (entry[0] === node || entry[0].contains(node)) return entry;
  return undefined;
}

function anchorFrom(event: Event): HTMLAnchorElement | null {
  for (const node of event.composedPath()) if (node instanceof HTMLAnchorElement) return node;
  return event.target instanceof Element ? event.target.closest('a[href]') : null;
}

function removeConfirmation(root: HTMLElement): void {
  confirmations.get(root)?.remove();
  confirmations.delete(root);
}

function confirmLink(root: HTMLElement, result: DetectionResult, anchor: HTMLAnchorElement): void {
  removeConfirmation(root);
  const { host, root: shadow } = createHost(PROTECTION_TAG, CSS);
  const row = document.createElement('div');
  row.className = 'row';
  const message = document.createElement('span');
  message.className = 'message';
  const lead = document.createElement('b');
  lead.textContent = 'Check this link. ';
  message.append(lead, linkRisk(result, anchor.href));
  message.title = `${linkRisk(result, anchor.href)} Matched evidence: ${evidenceSummary(result)}`;
  const open = document.createElement('button');
  open.type = 'button';
  open.textContent = 'Open anyway';
  open.addEventListener('click', (event) => {
    event.stopPropagation();
    removeConfirmation(root);
    if (!anchor.isConnected) return;
    bypassOnce.add(anchor);
    anchor.click();
  });
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = 'Cancel';
  cancel.addEventListener('click', (event) => {
    event.stopPropagation();
    removeConfirmation(root);
  });
  row.append(message, open, cancel);
  shadow.append(row);
  root.before(host);
  confirmations.set(root, host);
}

function showCopyNotice(root: HTMLElement, result: DetectionResult): void {
  const prior = notices.get(root);
  if (prior) {
    clearTimeout(prior.timer);
    prior.host.remove();
  }
  const { host, root: shadow } = createHost(COPY_NOTICE_TAG, CSS);
  const notice = document.createElement('div');
  notice.className = 'notice';
  notice.textContent = `Copied from a flagged comment — verify handles and links first. ${evidenceSummary(result, 1)}`;
  shadow.append(notice);
  root.before(host);
  const timer = setTimeout(() => {
    host.remove();
    notices.delete(root);
  }, 3_500);
  notices.set(root, { host, timer });
}

function listen(): void {
  if (listening) return;
  listening = true;
  addEventListener('click', (event) => {
    const anchor = anchorFrom(event);
    if (!anchor) return;
    if (bypassOnce.delete(anchor)) return;
    const entry = entryFor(anchor);
    if (!entry) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    confirmLink(entry[0], entry[1], anchor);
  }, true);
  document.addEventListener('copy', () => {
    const selection = getSelection();
    const copied = selection?.toString() ?? '';
    if (!/(?:@[\p{L}\p{N}_.-]{2,}|https?:\/\/|(?:[a-z0-9-]+\.)+[a-z]{2,})/iu.test(copied)) return;
    const entry = entryFor(selection?.anchorNode ?? null) ?? entryFor(selection?.focusNode ?? null);
    if (entry) showCopyNotice(entry[0], entry[1]);
  }, true);
}

/** Reconcile exactly the comments whose existing engine verdict warrants interaction guards. */
export function syncProtection(entries: ProtectedComment[]): void {
  const wanted = new Map(entries.filter((entry) => protectsLinks(entry.result)).map((entry) => [entry.root, entry.result]));
  for (const root of [...protectedComments.keys()]) {
    if (wanted.has(root) && root.isConnected) continue;
    protectedComments.delete(root);
    removeConfirmation(root);
    const notice = notices.get(root);
    if (notice) {
      clearTimeout(notice.timer);
      notice.host.remove();
      notices.delete(root);
    }
  }
  for (const [root, result] of wanted) protectedComments.set(root, result);
  syncHighlights();
  listen();
}

export function clearProtection(): void {
  for (const root of [...protectedComments.keys()]) removeConfirmation(root);
  protectedComments.clear();
  for (const { host, timer } of notices.values()) {
    clearTimeout(timer);
    host.remove();
  }
  notices.clear();
  for (const link of [...highlighted.keys()]) restoreHighlight(link);
}
