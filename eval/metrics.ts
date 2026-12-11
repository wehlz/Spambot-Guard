/**
 * Pure metric functions for the eval harness (no I/O).
 * "Positive" = predicted automated; ground-truth positive = label "bot".
 */
import type { Prediction } from './types';

export interface Confusion {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
}

/** A two-sided 95% confidence interval on a proportion. */
export interface Interval {
  lo: number;
  hi: number;
}

export interface BinaryMetrics extends Confusion {
  n: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
  /** Share of humans wrongly flagged — the metric users feel most. */
  humanFpr: number | null;
  accuracy: number | null;
  /** Wilson 95% intervals: what the sample size actually supports. */
  precisionCi: Interval | null;
  recallCi: Interval | null;
  humanFprCi: Interval | null;
  /** With zero human false positives, the rule-of-three 95% upper bound (3 / humans). */
  humanFprRuleOfThree: number | null;
}

/** z for a two-sided 95% interval. */
const Z95 = 1.959963984540054;

/**
 * Wilson score interval for `successes` out of `n` (95% by default). Unlike
 * the normal approximation it stays inside [0, 1] and is honest at 0 / n:
 * 0 false positives out of 102 humans is "≤ 3.6%", not "0%".
 */
export function wilson(successes: number, n: number, z = Z95): Interval | null {
  if (n <= 0) return null;
  const p = successes / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return {
    lo: successes === 0 ? 0 : Math.max(0, center - half),
    hi: successes === n ? 1 : Math.min(1, center + half),
  };
}

export interface Threshold {
  id: string;
  description: string;
  isPositive: (p: Prediction) => boolean;
}

/** What the UI shows: red "Likely automated" vs. yellow-or-red. */
export const THRESHOLDS: Threshold[] = [
  {
    id: 'likely-automated',
    description: 'suspicionLevel = high (trust < 40, red "Likely automated" badge)',
    isPositive: (p) => p.suspicionLevel === 'high',
  },
  {
    id: 'caution-or-worse',
    description: 'suspicionLevel ≠ low (trust < 70, yellow or red badge)',
    isPositive: (p) => p.suspicionLevel !== 'low',
  },
];

const ratio = (num: number, den: number): number | null => (den > 0 ? num / den : null);

export function confusion(preds: Prediction[], isPositive: (p: Prediction) => boolean): Confusion {
  const c: Confusion = { tp: 0, fp: 0, fn: 0, tn: 0 };
  for (const p of preds) {
    const predicted = isPositive(p);
    if (p.label === 'bot') predicted ? c.tp++ : c.fn++;
    else predicted ? c.fp++ : c.tn++;
  }
  return c;
}

export function binaryMetrics(c: Confusion): BinaryMetrics {
  const precision = ratio(c.tp, c.tp + c.fp);
  const recall = ratio(c.tp, c.tp + c.fn);
  const f1 =
    precision !== null && recall !== null && precision + recall > 0
      ? (2 * precision * recall) / (precision + recall)
      : precision !== null && recall !== null
        ? 0
        : null;
  const n = c.tp + c.fp + c.fn + c.tn;
  const humans = c.fp + c.tn;
  return {
    ...c,
    n,
    precision,
    recall,
    f1,
    humanFpr: ratio(c.fp, humans),
    accuracy: ratio(c.tp + c.tn, n),
    precisionCi: wilson(c.tp, c.tp + c.fp),
    recallCi: wilson(c.tp, c.tp + c.fn),
    humanFprCi: wilson(c.fp, humans),
    humanFprRuleOfThree: c.fp === 0 && humans > 0 ? Math.min(1, 3 / humans) : null,
  };
}

/**
 * ROC-AUC of suspicion (100 − trust) via the Mann–Whitney statistic
 * (ties count ½). Null if either class is absent.
 */
export function rocAuc(preds: Prediction[]): number | null {
  const bots = preds.filter((p) => p.label === 'bot').map((p) => 100 - p.trustScore);
  const humans = preds.filter((p) => p.label === 'human').map((p) => 100 - p.trustScore);
  if (bots.length === 0 || humans.length === 0) return null;
  let wins = 0;
  for (const b of bots) {
    for (const h of humans) wins += b > h ? 1 : b === h ? 0.5 : 0;
  }
  return wins / (bots.length * humans.length);
}

/**
 * Collapse flag variants so counts aggregate:
 * 'Excessive links (4)' → 'Excessive links'; 'Spam phrase: "dm me"' → 'Spam phrase'.
 */
export function flagKey(flag: string): string {
  return flag
    .replace(/^Page: /, '')
    .replace(/\s*\([^)]*\)\s*$/, '')
    .replace(/^(Spam phrase):.*$/, '$1')
    .trim();
}

export interface FlagStat {
  flag: string;
  fires: number;
  onBots: number;
  onHumans: number;
  /** Of the records this flag fired on, the share that are bots. */
  precision: number | null;
  /** Share of all humans this flag fired on. */
  humanFireRate: number | null;
  /** Share of all bots this flag fired on. */
  botFireRate: number | null;
}

export function perFlag(preds: Prediction[]): FlagStat[] {
  const humans = preds.filter((p) => p.label === 'human').length;
  const bots = preds.length - humans;
  const stats = new Map<string, { onBots: number; onHumans: number }>();
  for (const p of preds) {
    for (const key of new Set(p.flags.map(flagKey))) {
      const s = stats.get(key) ?? { onBots: 0, onHumans: 0 };
      p.label === 'bot' ? s.onBots++ : s.onHumans++;
      stats.set(key, s);
    }
  }
  return [...stats.entries()]
    .map(([flag, s]) => ({
      flag,
      fires: s.onBots + s.onHumans,
      onBots: s.onBots,
      onHumans: s.onHumans,
      precision: ratio(s.onBots, s.onBots + s.onHumans),
      humanFireRate: ratio(s.onHumans, humans),
      botFireRate: ratio(s.onBots, bots),
    }))
    // Flags that hit the most humans first — those are the ones to fix.
    .sort((a, b) => b.onHumans - a.onHumans || b.fires - a.fires || a.flag.localeCompare(b.flag));
}

export interface ThresholdReport {
  threshold: string;
  description: string;
  overall: BinaryMetrics;
  byPlatform: Record<string, BinaryMetrics>;
  bySource: Record<string, BinaryMetrics>;
  /** Private toolkit only (absent when no prediction carries it). */
  byDataSource?: Record<string, BinaryMetrics>;
  byPageKind?: Record<string, BinaryMetrics>;
}

export interface MetricsReport {
  labeled: number;
  bots: number;
  humans: number;
  rocAuc: number | null;
  thresholds: ThresholdReport[];
  flags: FlagStat[];
}

function groupBy<T>(items: T[], key: (t: T) => string): Record<string, T[]> {
  const out: Record<string, T[]> = {};
  for (const item of items) (out[key(item)] ??= []).push(item);
  return out;
}

export function computeMetrics(preds: Prediction[]): MetricsReport {
  const byPlatform = groupBy(preds, (p) => p.platform);
  const bySource = groupBy(preds, (p) => p.source);
  // Provenance breakdowns exist only for the private toolkit: the default
  // CI report (synthetic datasets) stays byte-identical.
  const byDataSource = preds.some((p) => p.dataSource) ? groupBy(preds, (p) => p.dataSource ?? 'unknown') : null;
  const byPageKind = preds.some((p) => p.pageKind) ? groupBy(preds, (p) => p.pageKind ?? 'unknown') : null;
  const sub = (groups: Record<string, Prediction[]>, t: Threshold) =>
    Object.fromEntries(
      Object.entries(groups)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, ps]) => [k, binaryMetrics(confusion(ps, t.isPositive))]),
    );

  return {
    labeled: preds.length,
    bots: preds.filter((p) => p.label === 'bot').length,
    humans: preds.filter((p) => p.label === 'human').length,
    rocAuc: rocAuc(preds),
    thresholds: THRESHOLDS.map((t) => ({
      threshold: t.id,
      description: t.description,
      overall: binaryMetrics(confusion(preds, t.isPositive)),
      byPlatform: sub(byPlatform, t),
      bySource: sub(bySource, t),
      ...(byDataSource ? { byDataSource: sub(byDataSource, t) } : {}),
      ...(byPageKind ? { byPageKind: sub(byPageKind, t) } : {}),
    })),
    flags: perFlag(preds),
  };
}

/**
 * Collapse comment labels to the unit the extension actually scores: one
 * account in one page/thread. If any labeled fragment is bot/scam, the
 * account label is bot; otherwise it is human. This prevents a benign
 * fragment from the same red-flagged scam account being counted as a human
 * false positive while retaining comment-level metrics as a separate view.
 */
export function collapseAccountPredictions(preds: Prediction[]): Prediction[] {
  const groups = new Map<string, Prediction[]>();
  for (const prediction of preds) {
    const key = prediction.accountKey ?? prediction.id;
    groups.set(key, [...(groups.get(key) ?? []), prediction]);
  }

  const accounts: Prediction[] = [];
  for (const [accountKey, group] of groups) {
    const labeledBot = group.find((prediction) => prediction.label === 'bot');
    const representative = labeledBot ?? group[0]!;
    const worst = group.reduce((current, prediction) =>
      prediction.trustScore < current.trustScore ? prediction : current,
    );
    accounts.push({
      ...representative,
      id: accountKey,
      accountKey,
      label: labeledBot ? 'bot' : 'human',
      trustScore: worst.trustScore,
      suspicionLevel: worst.suspicionLevel,
      flags: [...new Set(group.flatMap((prediction) => prediction.flags))],
    });
  }
  return accounts;
}
