/**
 * Eval harness: `npm run eval [-- --data <dir>] [--out <dir>] [--quiet]`
 *
 * Reads every *.jsonl under the data dir (default eval/datasets, including
 * the git-ignored private/ folder), scores each page through the SAME core
 * pipeline the extension uses, and writes:
 *   <out>/latest.json  — full metrics (machine-readable, diff-friendly)
 *   <out>/latest.md    — summary tables
 *
 * Runs in plain Node via tsx — imports src/core directly, no DOM shims.
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  coordinatePage,
  normalizeUsername,
  runDetection,
  scoreComments,
  type DetectionResult,
  type ExtractedData,
} from '../src/core';
import { computeMetrics, type BinaryMetrics, type Interval, type MetricsReport } from './metrics';
import type { EvalRecord, Prediction } from './types';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

interface Args {
  data: string;
  out: string;
  quiet: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    data: join(ROOT, 'eval', 'datasets'),
    out: join(ROOT, 'eval', 'results'),
    quiet: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--data') args.data = resolve(argv[++i] ?? '');
    else if (a === '--out') args.out = resolve(argv[++i] ?? '');
    else if (a === '--quiet') args.quiet = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return args;
}

export function listJsonl(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listJsonl(full));
    else if (name.endsWith('.jsonl')) out.push(full);
  }
  return out.sort();
}

function validate(r: unknown, where: string): EvalRecord {
  const v = r as Partial<EvalRecord>;
  const fail = (msg: string): never => {
    throw new Error(`${where}: ${msg}`);
  };
  if (typeof v !== 'object' || v === null) fail('not an object');
  if (typeof v.id !== 'string' || !v.id) fail('missing "id"');
  if (typeof v.platform !== 'string' || !v.platform) fail('missing "platform"');
  if (!(v.username === null || typeof v.username === 'string')) fail('"username" must be string|null');
  if (!(v.content === null || typeof v.content === 'string')) fail('"content" must be string|null');
  if (!(v.label === null || v.label === 'bot' || v.label === 'human')) {
    fail('"label" must be "bot", "human" or null');
  }
  if (typeof v.source !== 'string' || !v.source) fail('missing "source"');
  return v as EvalRecord;
}

export interface LoadedRecord extends EvalRecord {
  file: string;
}

export function loadRecords(files: string[]): LoadedRecord[] {
  const seen = new Set<string>();
  const records: LoadedRecord[] = [];
  for (const file of files) {
    const rel = relative(ROOT, file);
    readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .forEach((line, i) => {
        if (!line.trim() || line.trimStart().startsWith('//')) return;
        const where = `${rel}:${i + 1}`;
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch (e) {
          throw new Error(`${where}: invalid JSON (${(e as Error).message})`);
        }
        const r = validate(parsed, where);
        if (seen.has(r.id)) throw new Error(`${where}: duplicate id "${r.id}"`);
        seen.add(r.id);
        records.push({ ...r, file: rel });
      });
  }
  return records;
}

function toExtracted(r: EvalRecord): ExtractedData {
  return {
    username: r.username,
    content: r.content,
    platform: r.platform,
    url: `https://${r.platform}.eval.invalid/`,
    timestamp: r.timestamp,
    ...(r.threadId ? { threadId: r.threadId } : {}),
    ...(r.parentId ? { parentId: r.parentId } : {}),
  };
}

export interface ScoredRecord {
  record: LoadedRecord;
  result: DetectionResult;
}

/**
 * Score every record (labeled or not) page by page, exactly as the content
 * script does. Order follows the input.
 */
export function scoreRecords(records: LoadedRecord[]): ScoredRecord[] {
  const pages = new Map<string, LoadedRecord[]>();
  for (const r of records) {
    const key = `${r.file}::${r.pageId ?? r.id}`;
    const list = pages.get(key) ?? [];
    list.push(r);
    pages.set(key, list);
  }

  const byRecord = new Map<LoadedRecord, DetectionResult>();
  for (const page of pages.values()) {
    const platform = page[0]!.platform;
    const op = page.find((r) => r.isOp);
    const commentRecords = page.filter((r) => r !== op);
    const comments = commentRecords.map(toExtracted);

    const primary: DetectionResult | null = op ? runDetection(toExtracted(op)) : null;
    const map = scoreComments(comments, primary);
    const batch = primary ? [...comments, primary.data] : comments;
    let displayPrimary = primary;
    if (batch.length >= 3) {
      displayPrimary = coordinatePage(map, batch, platform, primary).displayPrimary;
    }

    for (const r of page) {
      const result =
        r === op && displayPrimary
          ? displayPrimary
          : (map.get(normalizeUsername(r.username)) ?? runDetection(toExtracted(r)));
      byRecord.set(r, result);
    }
  }
  return records.map((record) => ({ record, result: byRecord.get(record)! }));
}

/** Labeled records only, as metric inputs. */
export function predict(records: LoadedRecord[]): Prediction[] {
  const preds: Prediction[] = [];
  for (const { record: r, result } of scoreRecords(records)) {
    if (r.label === null) continue;
    preds.push({
      id: r.id,
      label: r.label,
      platform: r.platform,
      source: r.source,
      trustScore: result.trustScore,
      suspicionLevel: result.suspicionLevel,
      flags: result.flags,
    });
  }
  return preds;
}

const pct = (x: number | null): string => (x === null ? '—' : `${(x * 100).toFixed(1)}%`);

const ci = (i: Interval | null): string => (i === null ? '—' : `${pct(i.lo)}–${pct(i.hi)}`);

function metricsRow(label: string, m: BinaryMetrics): string {
  return (
    `| ${label} | ${m.n} | ${m.tp} | ${m.fp} | ${m.fn} | ${m.tn} | ` +
    `${pct(m.precision)} (${ci(m.precisionCi)}) | ${pct(m.recall)} (${ci(m.recallCi)}) | ${pct(m.f1)} | ` +
    `**${pct(m.humanFpr)}** (${ci(m.humanFprCi)}) | ${pct(m.humanFprRuleOfThree)} |`
  );
}

const METRICS_HEADER =
  '| | n | TP | FP | FN | TN | Precision (95% CI) | Recall (95% CI) | F1 | Human FPR (95% CI) | Rule of 3 |\n' +
  '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|';

export function toMarkdown(report: EvalReport): string {
  const { dataset, metrics } = report;
  const lines: string[] = ['# Spambot Guard — eval results', ''];

  const syntheticOnly =
    dataset.labeled > 0 && Object.keys(dataset.bySource).every((s) => s.startsWith('synthetic'));
  if (syntheticOnly) {
    lines.push(
      '> ⚠️ **All labeled records are synthetic.** These numbers are a regression check for the',
      '> scoring logic, not an accuracy claim. Add real labeled snapshots (see eval/README.md).',
      '',
    );
  }

  lines.push(
    `Generated ${report.generatedAt} · ${dataset.files.length} file(s) · ` +
      `${dataset.records} records (${dataset.labeled} labeled: ${metrics.bots} bot / ${metrics.humans} human, ` +
      `${dataset.unlabeled} unlabeled) · ROC-AUC ${metrics.rocAuc === null ? '—' : metrics.rocAuc.toFixed(3)}`,
    '',
    '95% confidence intervals are Wilson score intervals. "Rule of 3" is the 95% upper bound on the human',
    'false-positive rate when no human was flagged (3 ÷ humans): the most a zero can honestly claim.',
    '',
  );

  for (const t of metrics.thresholds) {
    lines.push(`## Threshold: \`${t.threshold}\``, '', t.description, '', METRICS_HEADER);
    lines.push(metricsRow('**Overall**', t.overall));
    for (const [k, m] of Object.entries(t.byPlatform)) lines.push(metricsRow(k, m));
    if (Object.keys(t.bySource).length > 1) {
      for (const [k, m] of Object.entries(t.bySource)) lines.push(metricsRow(`source: ${k}`, m));
    }
    lines.push('');
  }

  lines.push(
    '## Per-flag precision',
    '',
    'Sorted by how many humans each flag fired on — the top rows are the false-positive sources.',
    '',
    '| Flag | Fires | On bots | On humans | Precision | Fires on % of humans | Fires on % of bots |',
    '|---|---:|---:|---:|---:|---:|---:|',
  );
  for (const f of metrics.flags) {
    lines.push(
      `| ${f.flag} | ${f.fires} | ${f.onBots} | ${f.onHumans} | ${pct(f.precision)} | ${pct(f.humanFireRate)} | ${pct(f.botFireRate)} |`,
    );
  }
  if (metrics.flags.length === 0) lines.push('| _(no flags fired)_ | | | | | | |');
  lines.push('');
  return lines.join('\n');
}

export interface EvalReport {
  generatedAt: string;
  dataset: {
    files: string[];
    records: number;
    labeled: number;
    unlabeled: number;
    bySource: Record<string, number>;
  };
  metrics: MetricsReport;
  predictions: Prediction[];
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const files = listJsonl(args.data);
  if (files.length === 0) throw new Error(`No .jsonl datasets found in ${args.data}`);

  const records = loadRecords(files);
  const preds = predict(records);
  const bySource: Record<string, number> = {};
  for (const r of records) if (r.label !== null) bySource[r.source] = (bySource[r.source] ?? 0) + 1;

  const report: EvalReport = {
    generatedAt: new Date().toISOString(),
    dataset: {
      files: files.map((f) => relative(ROOT, f).replace(/\\/g, '/')),
      records: records.length,
      labeled: preds.length,
      unlabeled: records.length - preds.length,
      bySource,
    },
    metrics: computeMetrics(preds),
    predictions: preds,
  };

  mkdirSync(args.out, { recursive: true });
  const md = toMarkdown(report);
  writeFileSync(join(args.out, 'latest.json'), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(join(args.out, 'latest.md'), md);
  if (!args.quiet) process.stdout.write(`${md}\n`);
  process.stdout.write(
    `Wrote ${relative(ROOT, join(args.out, 'latest.json'))} and ${basename(join(args.out, 'latest.md'))}\n`,
  );
}

const invokedDirectly = resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`eval failed: ${(error as Error).message}\n`);
    process.exit(1);
  }
}
