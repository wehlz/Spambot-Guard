/**
 * Opt-in: comments with a high-confidence scam signal are folded behind a
 * one-line placeholder with a "Show anyway" button. Nothing is removed:
 * the comment is only hidden, and comes back if the setting is turned off.
 */
import { createHost } from './shadow';
import { THEME_CSS } from './theme';

export const COLLAPSED_TAG = 'sg-collapsed';
/** On a comment we hid, so a later copy of the script can find and restore it. */
export const FOLDED_ATTR = 'data-spambot-guard-folded';

const CSS = `
  ${THEME_CSS}
  :host { display: block; margin: 6px 0; }
  .row { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-radius: 8px;
    background: var(--sg-subtle); border: 1px solid var(--sg-border);
    font: 12px/1.4 system-ui, -apple-system, 'Segoe UI', sans-serif; color: var(--sg-muted); }
  b { color: var(--sg-high-fg); font-weight: 600; }
  button { all: unset; margin-left: auto; padding: 2px 4px; border-radius: 4px; cursor: pointer; color: var(--sg-accent); font-weight: 600; }
  button:hover { text-decoration: underline; }
  button:focus-visible { outline: 2px solid var(--sg-accent); outline-offset: 1px; }
`;

/** Collapsed comment → its placeholder. */
const collapsed = new Map<HTMLElement, HTMLElement>();
/** Comments the user chose to see: never folded again on this page. */
let revealed = new WeakSet<HTMLElement>();

function restore(comment: HTMLElement): void {
  collapsed.get(comment)?.remove();
  comment.style.removeProperty('display');
  comment.removeAttribute(FOLDED_ATTR);
  collapsed.delete(comment);
}

function fold(comment: HTMLElement, reason: string): void {
  const { host, root } = createHost(COLLAPSED_TAG, CSS);
  const row = document.createElement('div');
  row.className = 'row';
  const label = document.createElement('b');
  label.textContent = 'Likely scam hidden';
  const why = document.createElement('span');
  why.textContent = `· ${reason}`;
  const show = document.createElement('button');
  show.type = 'button';
  show.textContent = 'Show anyway';
  show.addEventListener('click', (event) => {
    event.stopPropagation();
    revealed.add(comment);
    restore(comment);
  });
  row.append(label, why, show);
  root.append(row);
  comment.before(host);
  comment.style.setProperty('display', 'none', 'important');
  comment.setAttribute(FOLDED_ATTR, '');
  collapsed.set(comment, host);
}

/**
 * Fold exactly `targets` (comment → reason); unfold everything else. Called
 * after every scan, so recycled or edited comments come back on their own.
 */
export function syncCollapsed(targets: Map<HTMLElement, string>): void {
  for (const comment of [...collapsed.keys()]) {
    if (!targets.has(comment) || !comment.isConnected) restore(comment);
  }
  for (const [comment, reason] of targets) {
    if (!collapsed.has(comment) && !revealed.has(comment)) fold(comment, reason);
  }
}

/** The placeholder standing in for a folded comment (a jump target). */
export const placeholderFor = (comment: HTMLElement): HTMLElement | undefined => collapsed.get(comment);

export function restoreAll(): void {
  for (const comment of [...collapsed.keys()]) restore(comment);
  revealed = new WeakSet();
}
