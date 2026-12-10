/**
 * Leftovers from an earlier copy of the content script. Firefox injects the
 * new version into open tabs when the extension updates, but the old copy's
 * badges, fold bars and comment ids stay in the page. Their shadow roots
 * belong to the dead copy (repainting them would throw), their buttons no
 * longer work, and a folded comment would stay hidden for good.
 */
import { INJECTED_SELECTOR } from '../../utils/dom-helpers';
import { COLLAPSED_TAG, FOLDED_ATTR } from './collapse';
import { SCANNED_ATTR } from './scan';

/** Remove everything a previous instance drew and unhide what it folded. Returns how many nodes were cleaned. */
export function clearStaleInstance(doc: Document = document): number {
  let cleaned = 0;
  const unfold = (comment: Element | null) => {
    if (!(comment instanceof HTMLElement)) return;
    comment.style.removeProperty('display');
    comment.removeAttribute(FOLDED_ATTR);
  };
  // The fold bar sits right before the comment it hid (also for copies that predate FOLDED_ATTR).
  for (const bar of doc.querySelectorAll(COLLAPSED_TAG)) {
    const next = bar.nextElementSibling;
    if (next instanceof HTMLElement && next.style.getPropertyValue('display') === 'none') unfold(next);
  }
  for (const comment of doc.querySelectorAll(`[${FOLDED_ATTR}]`)) unfold(comment);
  for (const link of doc.querySelectorAll<HTMLElement>('[data-spambot-guard-evidence]')) {
    link.style.removeProperty('outline');
    link.style.removeProperty('outline-offset');
    link.removeAttribute('data-spambot-guard-evidence');
    cleaned += 1;
  }
  for (const node of doc.querySelectorAll(INJECTED_SELECTOR)) {
    node.remove();
    cleaned += 1;
  }
  // Comment ids restart at c1 in the new copy: old ids would collide.
  for (const el of doc.querySelectorAll(`[${SCANNED_ATTR}]`)) {
    el.removeAttribute(SCANNED_ATTR);
    cleaned += 1;
  }
  return cleaned;
}
