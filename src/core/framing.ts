/**
 * Manipulative / shock framing ("🚨🚨 BREAKING", "SHARE BEFORE THEY DELETE",
 * long all-caps rants). CORROBORATIVE ONLY: real people write angrily in
 * capitals, so this never scores on its own. The coordinator adds it only to
 * accounts that already carry a coordination signal.
 */
import { scanSlice } from './limits';
import { memo } from './memo';

/** Hooks that only count in capitals ("breaking the record" is prose). */
const UPPER_HOOK = /\b(?:BREAKING|MUST WATCH|WAKE UP|EXPOSED|URGENT)\b/;
/** Spread-before-deletion hooks, any case. */
const SPREAD_HOOK =
  /\b(?:share (?:this )?before (?:they|it gets?|youtube|twitter|x|tiktok|reddit) (?:delete|deletes|deleted|remove|removes|ban|bans|censor)|they don'?t want you to (?:see|know)|spread the word before)\b/i;
const SIRENS = /(?:🚨|⚠️|⚠|‼️|❗)/gu;

const UPPER_MIN_LENGTH = 40;
const UPPER_MIN_SHARE = 0.4;

const framingMemo = memo(computeFraming);

export function hasManipulativeFraming(text: string | null | undefined): boolean {
  return !!text && framingMemo(text);
}

/** A whitespace-separated token that is a link ("https://…", "www.…", "youtu.be/…"). */
const LINK_TOKEN = /https?:\/\/|www\.|\.[a-z]{2,6}\//i;

function computeFraming(full: string): boolean {
  const text = scanSlice(full);
  if (UPPER_HOOK.test(text) || SPREAD_HOOK.test(text)) return true;
  if ((text.match(SIRENS)?.length ?? 0) >= 2 || /(?:🚨|⚠️?)\s*.*!{3,}/u.test(text)) return true;

  // Capitals share over real words only: links and caseless scripts don't
  // count, so a pasted song title ("PSY - GANGNAM STYLE M/V: youtu.be/…")
  // is not a rant. Needs 40+ cased letters. Token by token: a regex that
  // looked for a link inside every run of non-spaces was quadratic.
  const words = text
    .split(/\s+/)
    .filter((token) => !LINK_TOKEN.test(token))
    .join(' ');
  const upper = words.match(/\p{Lu}/gu)?.length ?? 0;
  const lower = words.match(/\p{Ll}/gu)?.length ?? 0;
  if (upper + lower >= UPPER_MIN_LENGTH && upper / (upper + lower) >= UPPER_MIN_SHARE) return true;
  return false;
}
