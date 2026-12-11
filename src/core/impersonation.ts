/**
 * Creator impersonation: an account named like the page author replying in
 * the author's own comment section ("@MrBeast.Giveaway" under a MrBeast
 * video). Pure and cheap: a few string ops per comment, nothing stored.
 *
 * Guardrails (0% human FPR):
 *  - The creator's own accounts never match (exact name or handle).
 *  - Creator names under 5 characters are ignored ("ali" vs "alice").
 *  - Role words are read only from the part of the handle that is NOT the
 *    creator's name, so fans of a creator called "CryptoDaily" are not
 *    "crypto" impersonators.
 *  - Ambiguous role words (support/official/team/help/admin) need an
 *    action or lure cue: brand sub-accounts like @DiscordSupport answering
 *    normally stay silent.
 */
import type { DetectionResult } from '../types';
import { HEURISTIC_POINTS } from './heuristics';
import { normalizeUsername } from './normalize';
import { analyzeScam, normalizeText, skeleton } from './scam';
import { buildReason, independentTrustOf, scoreHeuristics } from './scorer';

export const IMPERSONATION_FLAG = 'Creator impersonation';
export const LOOKALIKE_SCAM_FLAG = 'Creator lookalike with scam signal';

const MIN_CREATOR_LENGTH = 5;

/** Fire on their own inside an impersonating handle. */
const HIGH_RISK_WORDS = ['giveaway', 'winner', 'prize', 'reward', 'promo', 'telegram', 'whatsapp', 'airdrop', 'crypto'];
/** Fire only with an action / lure cue. */
const AMBIGUOUS_WORDS = ['support', 'official', 'team', 'help', 'admin'];

/** "check your inbox", "claim", "congratulations", "DM", gift/prize emoji. */
const ACTION_CUE =
  /\b(?:inbox|claim(?:ed|ing)?|congrat\w*|dm|message me|text me|contact me|reach out|winner|you won|prize|reward|gift)\b|🎁|🎉|🏆|💰|💸/u;

/** Lowercase letters and digits only: "@MrBeast.Giveaway" → "mrbeastgiveaway". */
const alnum = (s: string) => normalizeUsername(s).replace(/[^a-z0-9]/g, '');

/** Handle from a profile URL: /@MrBeast, x.com/handle, reddit /user/name. */
export function handleFromProfileLink(link: string | undefined): string {
  if (!link) return '';
  const path = link.replace(/^[a-z]+:\/\/[^/]+/i, '').split(/[?#]/)[0] ?? '';
  const segs = path.split('/').filter(Boolean);
  const at = segs.find((s) => s.startsWith('@'));
  if (at) return at.slice(1);
  if ((segs[0] === 'user' || segs[0] === 'u') && segs[1]) return segs[1];
  return segs[0] ?? '';
}

export interface Creator {
  /** Exact alnum forms of every creator identifier (never flagged). */
  exact: Set<string>;
  /** Skeletons of identifiers long enough to match on. */
  skeletons: string[];
}

/** Creator identifiers from the page subject (display name + handle). */
export function creatorFrom(primary: DetectionResult | null | undefined): Creator | null {
  const data = primary?.data;
  if (!data) return null;
  const names = [data.username ?? '', handleFromProfileLink(data.profileLink)].map(alnum).filter(Boolean);
  const exact = new Set(names);
  const skeletons = [...new Set(names.filter((n) => n.length >= MIN_CREATOR_LENGTH).map(skeleton))];
  return skeletons.length > 0 ? { exact, skeletons } : null;
}

export type ImpersonationLevel = 'impersonation' | 'lookalikeWithScam' | null;

/**
 * Classify one comment. `handle` is the commenter's username, `content` the
 * comment text.
 */
export function detectImpersonation(
  creator: Creator,
  handle: string | null | undefined,
  content: string | null | undefined,
): ImpersonationLevel {
  const own = alnum(handle ?? '');
  if (!own || creator.exact.has(own)) return null;
  const skel = skeleton(own);
  const creatorSkel = creator.skeletons.find((c) => skel.includes(c));
  if (!creatorSkel) return null;

  // Role words only from the rest of the handle ("giveaway" in mrbeastgiveaway).
  const rest = skel.replace(creatorSkel, '');
  const has = (words: string[]) => words.some((w) => rest.includes(skeleton(w)));

  if (has(HIGH_RISK_WORDS)) return 'impersonation';

  const text = content ?? '';
  const scam = text ? analyzeScam(text) : null;
  const scamSignal =
    !!scam &&
    (scam.contactHandoff || scam.testimonial || scam.payoutShill || scam.lure || !!scam.spamPhrase ||
      !!scam.lookalikeDomain || scam.evasion || scam.fakeSupport || scam.recovery ||
      scam.walletDrainer || scam.giveaway || scam.adultLure);

  if (has(AMBIGUOUS_WORDS) && (scamSignal || ACTION_CUE.test(normalizeText(text)))) {
    return 'impersonation';
  }
  return scamSignal ? 'lookalikeWithScam' : null;
}

/** Apply an impersonation finding to a comment's result (fresh copy). */
export function applyImpersonation(result: DetectionResult, level: ImpersonationLevel): DetectionResult {
  if (!level) return result;
  const [flag, points] =
    level === 'impersonation'
      ? [IMPERSONATION_FLAG, HEURISTIC_POINTS.creatorImpersonation]
      : [LOOKALIKE_SCAM_FLAG, HEURISTIC_POINTS.creatorLookalikeWithScam];
  if (result.flags.includes(flag)) return result;
  const flags = [...result.flags, flag];
  const scored = scoreHeuristics({ score: Math.min(100, 100 - independentTrustOf(result) + points), flags });
  return {
    ...result,
    trustScore: scored.trustScore,
    suspicionLevel: scored.suspicionLevel,
    recommendation: scored.recommendation,
    flags,
    reason: buildReason(flags, scored.trustScore),
    details: { ...result.details, heuristicScore: scored.trustScore, independentTrust: scored.independentTrust },
  };
}
