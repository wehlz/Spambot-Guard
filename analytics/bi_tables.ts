/**
 * Builds flat, BI-ready tables from scored eval records (pure, no I/O).
 *
 * Star schema:
 *   comments_scored  (fact, 1 row per comment)
 *   comment_flags    (bridge, 1 row per comment × flag)
 *   signals          (dimension, 1 row per scoring signal — includes signals that never fired)
 *   flag_performance (aggregate, platform × signal)
 *   threshold_curve  (aggregate, platform × trust threshold)
 *
 * Every column in comments_scored / comment_flags / signals is NON-NULL
 * (sentinels documented in analytics/README.md) so SQLite `.import` and
 * DuckDB `read_csv` type them identically. Aggregate ratios may be blank
 * when undefined (division by zero).
 */
import { createHash } from 'node:crypto';
import {
  normalizeUsername,
  parseTimestamp,
  SIGNAL_CATALOG,
  tokenize,
} from '../src/core';
import { flagKey } from '../eval/metrics';
import type { ScoredRecord } from '../eval/run';

export type Cell = string | number;
export type Row = Record<string, Cell>;

export const COMMENTS_SCORED_COLUMNS = [
  'run_id', 'record_id', 'page_id', 'dataset_file', 'source', 'platform',
  'label', 'is_labeled', 'is_bot', 'is_op', 'username_pseudonym',
  'content_chars', 'content_tokens', 'has_timestamp', 'timestamp_precision_s',
  'trust_score', 'suspicion_points', 'suspicion_level', 'score_band', 'score_band_floor',
  'pred_likely_automated', 'pred_caution_or_worse',
  'outcome_likely_automated', 'outcome_caution_or_worse',
  'flag_count', 'heuristic_flag_count', 'coordination_flag_count', 'is_coordinated', 'flags_joined',
] as const;

export const COMMENT_FLAGS_COLUMNS = [
  'run_id', 'record_id', 'flag', 'flag_raw', 'category', 'points', 'is_page_context',
] as const;

export const SIGNALS_COLUMNS = ['flag', 'category', 'points', 'confidence', 'trigger_rule'] as const;

export const FLAG_PERFORMANCE_COLUMNS = [
  'run_id', 'platform', 'flag', 'category', 'points',
  'labeled_comments', 'humans', 'bots', 'fires', 'fires_on_bots', 'fires_on_humans',
  'trigger_rate', 'precision', 'lift', 'human_fire_rate', 'bot_fire_rate',
  'share_of_false_positives', 'human_fp_rank',
] as const;

export const THRESHOLD_CURVE_COLUMNS = [
  'run_id', 'platform', 'threshold', 'tp', 'fp', 'fn', 'tn',
  'precision', 'recall', 'f1', 'human_fpr', 'flagged_share', 'is_shipped_threshold',
] as const;

/** Trust thresholds the UI actually uses (red < 40, yellow-or-red < 70). */
export const SHIPPED_THRESHOLDS = [40, 70] as const;

const SCORE_BANDS = [
  { floor: 90, label: '90-100' },
  { floor: 70, label: '70-89' },
  { floor: 40, label: '40-69' },
  { floor: 20, label: '20-39' },
  { floor: 0, label: '0-19' },
] as const;

export function scoreBand(trust: number): { label: string; floor: number } {
  const band = SCORE_BANDS.find((b) => trust >= b.floor) ?? SCORE_BANDS[SCORE_BANDS.length - 1]!;
  return { label: band.label, floor: band.floor };
}

/**
 * Stable pseudonym for joins across runs. NOT anonymization: public
 * usernames can be re-identified by hashing candidates. Keep outputs private.
 */
export function pseudonym(platform: string, username: string | null): string {
  const n = normalizeUsername(username);
  if (!n) return 'none';
  return createHash('sha256').update(`spambot-guard:${platform}:${n}`).digest('hex').slice(0, 12);
}

const ratio = (num: number, den: number): number | '' => (den > 0 ? round(num / den) : '');
const round = (x: number): number => Math.round(x * 1e6) / 1e6;

const catalogByFlag = new Map(SIGNAL_CATALOG.map((s) => [s.flag, s]));

function outcome(isLabeled: boolean, isBot: boolean, predicted: boolean): string {
  if (!isLabeled) return 'UNLABELED';
  if (isBot) return predicted ? 'TP' : 'FN';
  return predicted ? 'FP' : 'TN';
}

export interface BiTables {
  comments_scored: Row[];
  comment_flags: Row[];
  signals: Row[];
  flag_performance: Row[];
  threshold_curve: Row[];
}

export function buildBiTables(scored: ScoredRecord[], runId: string): BiTables {
  const comments: Row[] = [];
  const bridge: Row[] = [];
  /** record_id → normalized flags (deduped) for aggregate tables */
  const flagsByRecord = new Map<string, Set<string>>();

  for (const { record: r, result } of scored) {
    const isLabeled = r.label !== null;
    const isBot = r.label === 'bot';
    const ts = parseTimestamp(r.timestamp);
    const band = scoreBand(result.trustScore);
    const keys = new Map<string, string>(); // normalized → first raw
    for (const raw of result.flags) {
      const k = flagKey(raw);
      if (!keys.has(k)) keys.set(k, raw);
    }
    let heuristic = 0;
    let coordination = 0;
    for (const [k, raw] of keys) {
      const spec = catalogByFlag.get(k);
      if (spec?.category === 'coordination') coordination++;
      else heuristic++;
      bridge.push({
        run_id: runId,
        record_id: r.id,
        flag: k,
        flag_raw: raw,
        category: spec?.category ?? 'other',
        points: spec?.points ?? 0,
        is_page_context: raw.startsWith('Page: ') ? 1 : 0,
      });
    }
    flagsByRecord.set(r.id, new Set(keys.keys()));

    const predAuto = result.trustScore < SHIPPED_THRESHOLDS[0];
    const predCaution = result.trustScore < SHIPPED_THRESHOLDS[1];
    comments.push({
      run_id: runId,
      record_id: r.id,
      page_id: r.pageId ?? r.id,
      dataset_file: r.file.replace(/\\/g, '/'),
      source: r.source,
      platform: r.platform,
      label: r.label ?? 'unlabeled',
      is_labeled: isLabeled ? 1 : 0,
      is_bot: isBot ? 1 : 0,
      is_op: r.isOp ? 1 : 0,
      username_pseudonym: pseudonym(r.platform, r.username),
      content_chars: r.content?.length ?? 0,
      content_tokens: tokenize(r.content ?? '').length,
      has_timestamp: ts ? 1 : 0,
      timestamp_precision_s: ts ? ts.precisionMs / 1000 : -1,
      trust_score: result.trustScore,
      suspicion_points: 100 - result.trustScore,
      suspicion_level: result.suspicionLevel,
      score_band: band.label,
      score_band_floor: band.floor,
      pred_likely_automated: predAuto ? 1 : 0,
      pred_caution_or_worse: predCaution ? 1 : 0,
      outcome_likely_automated: outcome(isLabeled, isBot, predAuto),
      outcome_caution_or_worse: outcome(isLabeled, isBot, predCaution),
      flag_count: keys.size,
      heuristic_flag_count: heuristic,
      coordination_flag_count: coordination,
      is_coordinated: result.coordinated ? 1 : 0,
      // 'none' rather than '': DuckDB reads empty CSV fields as NULL, SQLite as ''.
      flags_joined: keys.size > 0 ? [...keys.keys()].join(' | ') : 'none',
    });
  }

  const signals: Row[] = SIGNAL_CATALOG.map((s) => ({
    flag: s.flag,
    category: s.category,
    points: s.points,
    confidence: s.confidence ?? 'n/a',
    trigger_rule: s.trigger,
  }));

  const labeled = comments.filter((c) => c.is_labeled === 1);
  const platforms = ['ALL', ...[...new Set(labeled.map((c) => String(c.platform)))].sort()];
  const subset = (p: string) => (p === 'ALL' ? labeled : labeled.filter((c) => c.platform === p));

  // flag_performance: every catalog signal (plus any unknown flag) per platform
  const allFlags = [...new Set([...SIGNAL_CATALOG.map((s) => s.flag), ...bridge.map((b) => String(b.flag))])];
  const flagPerformance: Row[] = [];
  for (const p of platforms) {
    const rows = subset(p);
    const humans = rows.filter((c) => c.is_bot === 0).length;
    const bots = rows.length - humans;
    const fpIds = new Set(rows.filter((c) => c.outcome_caution_or_worse === 'FP').map((c) => c.record_id));
    const perFlag = allFlags.map((flag) => {
      const hit = rows.filter((c) => flagsByRecord.get(String(c.record_id))?.has(flag));
      const onBots = hit.filter((c) => c.is_bot === 1).length;
      const onHumans = hit.length - onBots;
      const precision = ratio(onBots, hit.length);
      const spec = catalogByFlag.get(flag);
      return {
        run_id: runId,
        platform: p,
        flag,
        category: spec?.category ?? 'other',
        points: spec?.points ?? 0,
        labeled_comments: rows.length,
        humans,
        bots,
        fires: hit.length,
        fires_on_bots: onBots,
        fires_on_humans: onHumans,
        trigger_rate: ratio(hit.length, rows.length),
        precision,
        lift: precision === '' || bots === 0 ? '' : round(precision / (bots / rows.length)),
        human_fire_rate: ratio(onHumans, humans),
        bot_fire_rate: ratio(onBots, bots),
        share_of_false_positives: ratio(hit.filter((c) => fpIds.has(c.record_id)).length, fpIds.size),
        human_fp_rank: 0,
      } satisfies Row;
    });
    // Dense rank by human hits (desc) — rank 1 = biggest false-positive source.
    const distinct = [...new Set(perFlag.map((f) => f.fires_on_humans))].sort((a, b) => b - a);
    for (const f of perFlag) f.human_fp_rank = distinct.indexOf(f.fires_on_humans) + 1;
    perFlag.sort((a, b) => a.human_fp_rank - b.human_fp_rank || b.fires - a.fires || a.flag.localeCompare(b.flag));
    flagPerformance.push(...perFlag);
  }

  // threshold_curve: positive = trust < threshold
  const thresholdCurve: Row[] = [];
  for (const p of platforms) {
    const rows = subset(p);
    for (let t = 0; t <= 100; t += 5) {
      let tp = 0, fp = 0, fn = 0, tn = 0;
      for (const c of rows) {
        const pos = Number(c.trust_score) < t;
        if (c.is_bot === 1) pos ? tp++ : fn++;
        else pos ? fp++ : tn++;
      }
      thresholdCurve.push({
        run_id: runId,
        platform: p,
        threshold: t,
        tp, fp, fn, tn,
        precision: ratio(tp, tp + fp),
        recall: ratio(tp, tp + fn),
        f1: ratio(2 * tp, 2 * tp + fp + fn),
        human_fpr: ratio(fp, fp + tn),
        flagged_share: ratio(tp + fp, rows.length),
        is_shipped_threshold: (SHIPPED_THRESHOLDS as readonly number[]).includes(t) ? 1 : 0,
      });
    }
  }

  return {
    comments_scored: comments,
    comment_flags: bridge,
    signals,
    flag_performance: flagPerformance,
    threshold_curve: thresholdCurve,
  };
}

/** RFC 4180 CSV: quote fields containing comma, quote, CR or LF. */
export function toCsv(columns: readonly string[], rows: Row[]): string {
  const cell = (v: Cell | undefined): string => {
    const s = v === undefined ? '' : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns.join(','), ...rows.map((r) => columns.map((c) => cell(r[c])).join(','))].join('\n') + '\n';
}
