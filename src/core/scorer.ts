import type { DetectionResult } from '../types';
import { FINANCE_DESTINATION_FLAG, type HeuristicResult } from './heuristics';

export type SuspicionLevel = 'low' | 'medium' | 'high';

export interface ScoredResult {
  /** 0–100, higher = more trustworthy. */
  trustScore: number;
  suspicionLevel: SuspicionLevel;
  recommendation: string;
  flags: string[];
  /** Trust from every other signal; set only when a yellow-floor flag lowered it. */
  independentTrust?: number;
}

/**
 * User-facing wording for the high-suspicion bucket. These badges sit next
 * to real people's names, so the label describes a likelihood, not a fact.
 */
export const HIGH_SUSPICION_LABEL = 'Likely automated';

/** Shown in every tooltip: the score is evidence to weigh, not a judgment. */
export const SIGNAL_DISCLAIMER = 'A signal, not a verdict.';

export type TrustLabel = 'Likely Legitimate' | 'Caution' | typeof HIGH_SUSPICION_LABEL;

/** Green ≥ 70, yellow ≥ 40, red below. The only place these thresholds live. */
export function suspicionLevelFromTrust(trustScore: number): SuspicionLevel {
  if (trustScore >= 70) return 'low';
  if (trustScore >= 40) return 'medium';
  return 'high';
}

const LABELS: Record<SuspicionLevel, TrustLabel> = {
  low: 'Likely Legitimate',
  medium: 'Caution',
  high: HIGH_SUSPICION_LABEL,
};

export function getTrustLabel(trustScore: number): TrustLabel {
  return LABELS[suspicionLevelFromTrust(trustScore)];
}

/** Never vouches for anyone: a green result only says nothing serious fired. */
function recommend(level: SuspicionLevel, flagged: boolean): string {
  if (level === 'high') return 'This account shows strong bot-like indicators.';
  if (level === 'medium') return 'Some suspicious signals – proceed with caution.';
  return flagged ? 'Minor signals only – not enough to flag this account.' : 'No scam or bot signals detected.';
}

/**
 * Red needs evidence of a concrete scam mechanism or of coordination. These
 * flag names (prefix match; "Page: …" awareness flags never count) are the
 * only ones that can take an account below trust 40.
 */
export const RED_ELIGIBLE_FLAGS = [
  // Scam mechanisms
  'Link-in-bio lure',
  'Contact handoff',
  'Investment testimonial pattern',
  'Lookalike domain',
  'Lookalike / spoofed news domain',
  'Fake support account threat',
  'Recovery scam',
  'Wallet drainer or airdrop phishing',
  'Fake giveaway handoff',
  'Payout shill',
  'Adult profile lure',
  'Disguised link',
  'Obfuscated spam text',
  'Creator impersonation',
  'Creator lookalike with scam signal',
  // Coordination across accounts
  'Near-identical comments detected',
  'Reply swarm detected',
  'Burst activity detected',
  'Cross-account vouching handoff chain',
  'Repeated-advisor testimonial ring',
  'Coordinated link sharing',
  'Coordinated domain push',
] as const;

/**
 * Pure username and comment-shape signals: how a handle looks and how
 * someone types (caps, emoji, laughing "lmaooo", one-word replies). Alone,
 * however many stack up, they never flag anyone: trust stays ≥ 70.
 */
export const SHAPE_FLAGS = [
  'Username ends with digits',
  'Randomized username pattern',
  'Generic username pattern',
  'Very short comment',
  'Excessive emojis',
  'All caps content',
  'Repeated words',
  'Repetitive characters',
] as const;

/** Shape-only ceiling: trust 70, the top of "unflagged". */
export const SHAPE_ONLY_MAX_SUSPICION = 30;

/**
 * Weak content cues without a scam mechanism (spam phrases, link counts, LLM
 * boilerplate, account metadata, username clustering, shock framing) can
 * reach yellow, never red.
 */
export const WEAK_CUE_MAX_SUSPICION = 60;

/**
 * Flags with a true marginal yellow cap. They add no points; after every
 * other signal is scored, trust becomes min(trust, 40). An account already
 * red stays exactly as red, and removing them never turns red into non-red.
 */
export const YELLOW_FLOOR_FLAGS = [FINANCE_DESTINATION_FLAG] as const;
export const YELLOW_FLOOR_TRUST = 100 - WEAK_CUE_MAX_SUSPICION;

export function isYellowFloorFlag(flag: string): boolean {
  return YELLOW_FLOOR_FLAGS.some((f) => flag.startsWith(f));
}

/** Trust without yellow-floor flags: what later stages (impersonation, coordination) build on. */
export function independentTrustOf(result: DetectionResult): number {
  return result.details.independentTrust ?? result.trustScore;
}

function cappedSuspicion(score: number, flags: readonly string[]): number {
  return flags.some(isRedEligibleFlag)
    ? score
    : flags.some(isContentCue)
      ? Math.min(score, WEAK_CUE_MAX_SUSPICION)
      : Math.min(score, SHAPE_ONLY_MAX_SUSPICION);
}

export function isRedEligibleFlag(flag: string): boolean {
  return RED_ELIGIBLE_FLAGS.some((f) => flag.startsWith(f));
}

export function isShapeFlag(flag: string): boolean {
  return SHAPE_FLAGS.some((f) => flag.startsWith(f));
}

/** Any flag that says something about content or behavior, not just looks. "Page: …" never counts. */
const isContentCue = (flag: string) => !isShapeFlag(flag) && !flag.startsWith('Page: ');

/**
 * Trust = 100 − suspicion, clamped to 0–100. Shape-only results stay
 * unflagged, weak cues stop at yellow, red needs a scam or coordination signal.
 * Yellow-floor flags are applied last (see YELLOW_FLOOR_FLAGS).
 */
export function scoreHeuristics(heuristic: HeuristicResult): ScoredResult {
  const scoring = heuristic.flags.filter((flag) => !isYellowFloorFlag(flag));
  const independentTrust = Math.max(0, Math.min(100, 100 - cappedSuspicion(heuristic.score, scoring)));
  const floored = scoring.length < heuristic.flags.length;
  const trustScore = floored ? Math.min(independentTrust, YELLOW_FLOOR_TRUST) : independentTrust;
  const suspicionLevel = suspicionLevelFromTrust(trustScore);
  return {
    trustScore,
    suspicionLevel,
    recommendation: recommend(suspicionLevel, heuristic.flags.length > 0),
    flags: heuristic.flags,
    ...(floored ? { independentTrust } : {}),
  };
}

export function buildReason(flags: string[], trustScore: number): string {
  if (flags.length === 0) return 'No suspicious signals detected.';
  const more = flags.length > 3 ? ` (+${flags.length - 3} more)` : '';
  return `Trust score ${trustScore}/100. Signals: ${flags.slice(0, 3).join('; ')}${more}.`;
}
