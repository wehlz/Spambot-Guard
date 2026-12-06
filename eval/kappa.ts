/**
 * `npm run eval:kappa` — how far to trust the LLM pre-labels.
 *
 * Compares imported pre-labels (prelabels.jsonl) with blind human labels
 * (labelSource "human_gold" by default) on the same comments, and reports:
 *  - Cohen's kappa over all three classes, and over the binary subset where
 *    both said human or scam / bot
 *  - the 3 × 3 confusion matrix
 *  - accuracy by LLM confidence (the auto-accept rule only trusts "high")
 *  - the spot-check audit: human verdicts on would-be auto-accepted rows,
 *    i.e. the measured error rate of what `llm_agreed` lets through
 *
 * `--sources human_gold,human_audit` widens the comparison; audit rows are
 * chosen BECAUSE the LLM disagreed or hedged, so they bias kappa downward.
 */
import { wilson, type Interval } from './metrics';
import { readPrelabels, type PrelabelEntry } from './prelabel';
import {
  isMain,
  labelsByCkey,
  parseFlags,
  privatePaths,
  type HumanLabel,
  type LabeledRecord,
  type LabelSource,
  type LlmConfidence,
  type PrivatePaths,
} from './private-data';

export const CLASSES = ['human', 'bot', 'uncertain'] as const;
export type Klass = (typeof CLASSES)[number];

export const fromLlm = (l: PrelabelEntry['label']): Klass => (l === 'scam_bot' ? 'bot' : l);

/** rows = LLM, columns = human. */
export type Matrix = Record<Klass, Record<Klass, number>>;

export function emptyMatrix(): Matrix {
  const row = () => ({ human: 0, bot: 0, uncertain: 0 });
  return { human: row(), bot: row(), uncertain: row() };
}

/** Cohen's kappa for a square confusion matrix over `classes`; null when undefined (no data, or chance agreement is 1). */
export function cohenKappa(m: Matrix, classes: readonly Klass[] = CLASSES): number | null {
  let n = 0;
  let agree = 0;
  const rows: Record<string, number> = {};
  const cols: Record<string, number> = {};
  for (const a of classes) {
    for (const b of classes) {
      const v = m[a][b];
      n += v;
      rows[a] = (rows[a] ?? 0) + v;
      cols[b] = (cols[b] ?? 0) + v;
      if (a === b) agree += v;
    }
  }
  if (n === 0) return null;
  const po = agree / n;
  const pe = classes.reduce((s, k) => s + ((rows[k] ?? 0) / n) * ((cols[k] ?? 0) / n), 0);
  if (pe >= 1) return null;
  return (po - pe) / (1 - pe);
}

export interface AgreementReport {
  sources: LabelSource[];
  pairs: number;
  matrix: Matrix;
  kappa: number | null;
  binaryPairs: number;
  binaryKappa: number | null;
  /** LLM confidence → agreement on binary pairs. */
  byConfidence: Record<LlmConfidence, { n: number; agree: number; ci: Interval | null }>;
  /** Spot-checked would-be auto rows a human audited: how often the human agreed. */
  spotCheck: { n: number; agree: number; ci: Interval | null };
  /** Humans the LLM called scam_bot with high confidence (worst case for auto-accept). */
  highConfidenceBotOnHuman: number;
}

export function computeAgreement(prelabels: Map<string, PrelabelEntry>, labels: Map<string, LabeledRecord>, sources: LabelSource[] = ['human_gold']): AgreementReport {
  const matrix = emptyMatrix();
  const byConfidence: AgreementReport['byConfidence'] = {
    high: { n: 0, agree: 0, ci: null },
    medium: { n: 0, agree: 0, ci: null },
    low: { n: 0, agree: 0, ci: null },
  };
  const spot = { n: 0, agree: 0, ci: null as Interval | null };
  let pairs = 0;
  let highBotOnHuman = 0;
  for (const [ckey, p] of prelabels) {
    const l = labels.get(ckey);
    if (!l) continue;
    const llm = fromLlm(p.label);
    const human: HumanLabel = l.label;
    if (l.labelSource === 'human_audit' && p.auditReason === 'spot-check' && human !== 'uncertain') {
      spot.n++;
      if (llm === human) spot.agree++;
    }
    if (!sources.includes(l.labelSource ?? 'human')) continue;
    pairs++;
    matrix[llm][human]++;
    if (llm !== 'uncertain' && human !== 'uncertain') {
      const c = byConfidence[p.confidence];
      c.n++;
      if (llm === human) c.agree++;
      if (p.confidence === 'high' && llm === 'bot' && human === 'human') highBotOnHuman++;
    }
  }
  for (const c of Object.values(byConfidence)) c.ci = wilson(c.agree, c.n);
  spot.ci = wilson(spot.agree, spot.n);
  const binary: Klass[] = ['human', 'bot'];
  return {
    sources,
    pairs,
    matrix,
    kappa: cohenKappa(matrix),
    binaryPairs: binary.reduce((s, a) => s + binary.reduce((t, b) => t + matrix[a][b], 0), 0),
    binaryKappa: cohenKappa(matrix, binary),
    byConfidence,
    spotCheck: spot,
    highConfidenceBotOnHuman: highBotOnHuman,
  };
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const ciText = (ci: Interval | null) => (ci ? `${pct(ci.lo)}–${pct(ci.hi)}` : '—');
const k = (x: number | null) => (x === null ? '—' : x.toFixed(3));

/** Landis & Koch wording, for orientation only. */
export function kappaWords(x: number | null): string {
  if (x === null) return 'undefined';
  if (x < 0.2) return 'slight';
  if (x < 0.4) return 'fair';
  if (x < 0.6) return 'moderate';
  if (x < 0.8) return 'substantial';
  return 'almost perfect';
}

export function formatAgreement(r: AgreementReport): string {
  const lines = [
    `# LLM pre-labels vs ${r.sources.join(' + ')} labels`,
    '',
    `${r.pairs} comment(s) labeled by both.`,
    '',
    `- Cohen's kappa (human / bot / uncertain): **${k(r.kappa)}** (${kappaWords(r.kappa)})`,
    `- Cohen's kappa (binary, ${r.binaryPairs} pairs where both chose human or bot): **${k(r.binaryKappa)}** (${kappaWords(r.binaryKappa)})`,
    '',
    '| LLM ↓ / human → | human | bot | uncertain |',
    '|---|---:|---:|---:|',
    ...CLASSES.map((a) => `| ${a === 'bot' ? 'scam_bot' : a} | ${CLASSES.map((b) => r.matrix[a][b]).join(' | ')} |`),
    '',
    '| LLM confidence | Binary pairs | Agree | Accuracy (95% CI) |',
    '|---|---:|---:|---:|',
    ...(['high', 'medium', 'low'] as const).map((c) => {
      const x = r.byConfidence[c];
      return `| ${c} | ${x.n} | ${x.agree} | ${x.n ? pct(x.agree / x.n) : '—'} (${ciText(x.ci)}) |`;
    }),
    '',
    `Spot-check of the auto-accept rule (audited would-be llm_agreed rows): ` +
      (r.spotCheck.n ? `${r.spotCheck.agree}/${r.spotCheck.n} confirmed, ${pct(r.spotCheck.agree / r.spotCheck.n)} (${ciText(r.spotCheck.ci)})` : 'none audited yet'),
    `High-confidence scam_bot on a real human: ${r.highConfidenceBotOnHuman}`,
  ];
  if (r.pairs < 100) lines.push('', `Only ${r.pairs} pair(s): label the gold set (\`npm run eval:label -- --gold\`) and export / import it before trusting these numbers.`);
  return lines.join('\n');
}

if (isMain(import.meta.url)) {
  try {
    const f = parseFlags(process.argv.slice(2), { dir: 'string', sources: 'string' });
    const paths: PrivatePaths = privatePaths(typeof f.dir === 'string' ? f.dir : undefined);
    const sources = (typeof f.sources === 'string' ? f.sources : 'human_gold').split(',').map((s) => s.trim()) as LabelSource[];
    const valid: LabelSource[] = ['human', 'human_gold', 'human_audit'];
    for (const s of sources) if (!valid.includes(s)) throw new Error(`--sources: ${s} is not one of ${valid.join(', ')}`);
    const report = computeAgreement(readPrelabels(paths), labelsByCkey(paths.labeled), sources);
    process.stdout.write(`${formatAgreement(report)}\n`);
  } catch (error) {
    process.stderr.write(`kappa failed: ${(error as Error).message}\n`);
    process.exit(1);
  }
}
