import type { HeuristicResult } from './heuristics';

export type SuspicionLevel = 'low' | 'medium' | 'high';

export interface ScoredResult {
  /** 0–100, higher = more trustworthy. */
  trustScore: number;
  suspicionLevel: SuspicionLevel;
  recommendation: string;
  flags: string[];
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

/** Trust = 100 − suspicion, clamped to 0–100. */
export function scoreHeuristics(heuristic: HeuristicResult): ScoredResult {
  const trustScore = Math.max(0, Math.min(100, 100 - heuristic.score));
  const suspicionLevel = suspicionLevelFromTrust(trustScore);
  return {
    trustScore,
    suspicionLevel,
    recommendation: recommend(suspicionLevel, heuristic.flags.length > 0),
    flags: heuristic.flags,
  };
}

export function buildReason(flags: string[], trustScore: number): string {
  if (flags.length === 0) return 'No suspicious signals detected.';
  const more = flags.length > 3 ? ` (+${flags.length - 3} more)` : '';
  return `Trust score ${trustScore}/100. Signals: ${flags.slice(0, 3).join('; ')}${more}.`;
}
