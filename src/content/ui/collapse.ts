/**
 * Opt-in: comments with a high-confidence scam signal are folded behind a
 * one-line placeholder with a "Show anyway" button. Nothing is removed:
 * the comment is only hidden, and comes back if the setting is turned off.
 */
import { createHost } from './shadow';

export const COLLAPSED_TAG = 'sg-collapsed';

const CSS = `
  :host { display: block; margin: 6px 0; }
  .row { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-radius: 8px;
    background: rgba(239, 68, 68, .08); border: 1px dashed rgba(239, 68, 68, .45);
    font: 12px/1.4 system-ui, -apple-system, 'Segoe UI', sans-serif; color: #94a3b8; }
  b { color: #ef4444; font-weight: 600; }
  button { all: unset; margin-left: auto; cursor: pointer; color: #cbd5e1; text-decoration: underline; }
`;

/** Collapsed comment → its placeholder. */
const collapsed = new Map<HTMLElement, HTMLElement>();
/** Comments the user chose to see: never folded again on this page. */
let revealed = new WeakSet<HTMLElement>();

function restore(comment: HTMLElement): void {
  collapsed.get(comment)?.remove();
  comment.style.removeProperty('display');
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
