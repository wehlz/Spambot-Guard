/**
 * Eval harness: `npm run eval [-- --data <dir>] [--out <dir>] [--quiet]`
 *
 * Reads every *.jsonl under the data dir (default eval/datasets, including
 * the git-ignored private/ folder), scores each page through the SAME core
 * pipeline the extension uses, and writes:
 *   <out>/latest.json  — full metrics (machine-readable, diff-friendly)
 *   <out>/latest.md    — summary tables
 *
 * The real-data toolkit's own files (private/raw, pool, queue, labeled-2026,
 * splits, results) are skipped here: they have their own schema. Evaluate a
 * labeled split with `npm run eval -- --dataset private/splits/holdout.jsonl`
 * (path relative to eval/datasets, or any path): per-platform precision,
 * recall and human FPR with Wilson 95% intervals, written to
 * private/results/<name>/ (never to the committed eval/results/).
 *
 * Runs in plain Node via tsx — imports src/core directly, no DOM shims.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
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
import {
  collapseAccountPredictions,
  computeMetrics,
  type BinaryMetrics,
  type Interval,
  type MetricsReport,
} from './metrics';
import { DEFAULT_PRIVATE_DIR, TOOLKIT_ENTRIES } from './private-data';
import type { EvalRecord, Prediction } from './types';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

interface Args {
  data: string;
  out: string | null;
  quiet: boolean;
  /** A private labeled file (toolkit schema) instead of a dataset folder. */
  dataset: string | null;
  /** Private toolkit folder (raw/, .salt) for --dataset; defaults to eval/datasets/private. */
  dir: string | null;
  /** Allow stored ingest-time scores; such a run is exploratory, never a release gate. */
  exploratoryFallback: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    data: join(ROOT, 'eval', 'datasets'),
    out: null,
    quiet: false,
    dataset: null,
    dir: null,
    exploratoryFallback: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--data') args.data = resolve(argv[++i] ?? '');
    else if (a === '--out') args.out = resolve(argv[++i] ?? '');
    else if (a === '--quiet') args.quiet = true;
    else if (a === '--dataset') args.dataset = argv[++i] ?? '';
    else if (a === '--dir') args.dir = resolve(argv[++i] ?? '');
    else if (a === '--exploratory-fallback') args.exploratoryFallback = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return args;
}

/** `private/splits/holdout.jsonl` → eval/datasets/private/…; an existing path is taken as is. */
export function resolveDataset(path: string): string {
  if (!path) throw new Error('--dataset needs a path, e.g. private/splits/holdout.jsonl');
  const underDatasets = join(ROOT, 'eval', 'datasets', path);
  return existsSync(path) && !existsSync(underDatasets) ? resolve(path) : underDatasets;
}

const TOOLKIT_PATHS = new Set(TOOLKIT_ENTRIES.map((e) => resolve(DEFAULT_PRIVATE_DIR, e)));

export function listJsonl(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (TOOLKIT_PATHS.has(resolve(full))) continue;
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
    ...(r.links?.length ? { links: r.links } : {}),
    // Creator impersonation reads the handle back out of the profile link, as in the browser.
    ...(r.profileHandle ? { profileLink: `https://${r.platform}.eval.invalid/@${r.profileHandle}` } : {}),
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
      accountKey: `${r.file}::${r.pageId ?? r.id}::${normalizeUsername(r.username) || `record:${r.id}`}`,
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
  const commentMetrics = report.commentMetrics ?? metrics;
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
      `${dataset.records} records (${dataset.labeled} labeled comments, ${dataset.labeledAccounts ?? metrics.labeled} labeled accounts, ` +
      `${dataset.unlabeled} unlabeled comments)`,
    '',
    'Account-in-thread is the primary unit because the extension keeps each account’s worst comment on the page.',
    'Comment-level metrics are reported separately and show the account verdict repeated on each labeled fragment.',
    '',
    '95% confidence intervals are Wilson score intervals. "Rule of 3" is the 95% upper bound on the human',
    'false-positive rate when no human was flagged (3 ÷ humans): the most a zero can honestly claim.',
    '',
  );

  const appendMetricView = (title: string, view: MetricsReport): void => {
    lines.push(
      `## ${title}`,
      '',
      `${view.labeled} labeled ${title === 'Account-in-thread metrics' ? 'accounts' : 'comments'}: ` +
        `${view.bots} bot / ${view.humans} human · ROC-AUC ${view.rocAuc === null ? '—' : view.rocAuc.toFixed(3)}`,
      '',
    );
    for (const t of view.thresholds) {
      lines.push(`### Threshold: \`${t.threshold}\``, '', t.description, '', METRICS_HEADER);
      lines.push(metricsRow('**Overall**', t.overall));
      for (const [k, m] of Object.entries(t.byPlatform)) lines.push(metricsRow(k, m));
      if (Object.keys(t.bySource).length > 1) {
        for (const [k, m] of Object.entries(t.bySource)) lines.push(metricsRow(`source: ${k}`, m));
      }
      for (const [k, m] of Object.entries(t.byDataSource ?? {})) lines.push(metricsRow(`collected via: ${k}`, m));
      for (const [k, m] of Object.entries(t.byPageKind ?? {})) lines.push(metricsRow(`page kind: ${k}`, m));
      lines.push('');
    }
  };
  appendMetricView('Account-in-thread metrics', metrics);
  appendMetricView('Comment-level metrics', commentMetrics);

  lines.push(
    '## Per-flag precision (account-in-thread)',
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
  lines.push(
    '',
    '## Per-flag precision (comment level)',
    '',
    '| Flag | Fires | On bots | On humans | Precision | Fires on % of humans | Fires on % of bots |',
    '|---|---:|---:|---:|---:|---:|---:|',
  );
  for (const f of commentMetrics.flags) {
    lines.push(
      `| ${f.flag} | ${f.fires} | ${f.onBots} | ${f.onHumans} | ${pct(f.precision)} | ${pct(f.humanFireRate)} | ${pct(f.botFireRate)} |`,
    );
  }
  if (commentMetrics.flags.length === 0) lines.push('| _(no flags fired)_ | | | | | | |');
  lines.push('');
  return lines.join('\n');
}

export interface EvalReport {
  generatedAt: string;
  dataset: {
    files: string[];
    records: number;
    labeled: number;
    /** Distinct labeled accounts within pages/threads. */
    labeledAccounts?: number;
    unlabeled: number;
    bySource: Record<string, number>;
  };
  metrics: MetricsReport;
  /** Same account verdicts evaluated once per labeled comment fragment. */
  commentMetrics?: MetricsReport;
  /** Account-in-thread predictions (primary reporting unit). */
  predictions: Prediction[];
}

/** Write latest.json + latest.md for a report. */
function writeReport(report: EvalReport, out: string, quiet: boolean): void {
  mkdirSync(out, { recursive: true });
  const md = toMarkdown(report);
  writeFileSync(join(out, 'latest.json'), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(join(out, 'latest.md'), md);
  if (!quiet) process.stdout.write(`${md}\n`);
  process.stdout.write(`Wrote ${relative(ROOT, join(out, 'latest.json'))} and ${basename(join(out, 'latest.md'))}\n`);
}

async function runPrivate(args: Args): Promise<void> {
  // Loaded lazily: private-score imports this module.
  const { evaluatePrivateDataset, privateResultsDir } = await import('./private-score');
  const { privatePaths } = await import('./private-data');
  const file = resolveDataset(args.dataset!);
  if (!existsSync(file)) throw new Error(`${file} not found (run \`npm run eval:split\` first?)`);
  const paths = privatePaths(args.dir ?? undefined);
  const { report, fromStoredScore, matchedByCommentOnly, uncertain } = evaluatePrivateDataset(file, paths, {
    exploratoryFallback: args.exploratoryFallback,
  });
  writeReport(report, args.out ?? privateResultsDir(paths, file), args.quiet);
  process.stdout.write(
    'Strata: `real-random` is the unbiased everyday estimate; `real-active` is deliberately hard and over-samples borderline cases.\n',
  );
  if (uncertain > 0) process.stdout.write(`${uncertain} record(s) labeled uncertain were left out.\n`);
  process.stdout.write(
    `Live rescoring: ${report.dataset.labeled - fromStoredScore}/${report.dataset.labeled} record(s); stored-score fallbacks: ${fromStoredScore}` +
      (matchedByCommentOnly > 0 ? `; ${matchedByCommentOnly} matched by unique comment identity after their export left raw/` : '') +
      '.\n',
  );
  if (fromStoredScore > 0) {
    process.stdout.write(
      `EXPLORATORY ONLY (not a release gate): ${fromStoredScore} record(s) used their ingest-time score because no unambiguous raw comment matched.\n`,
    );
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.dataset !== null) return runPrivate(args);
  const files = listJsonl(args.data);
  if (files.length === 0) throw new Error(`No .jsonl datasets found in ${args.data}`);

  const records = loadRecords(files);
  const commentPreds = predict(records);
  const preds = collapseAccountPredictions(commentPreds);
  const bySource: Record<string, number> = {};
  for (const r of records) if (r.label !== null) bySource[r.source] = (bySource[r.source] ?? 0) + 1;

  const report: EvalReport = {
    generatedAt: new Date().toISOString(),
    dataset: {
      files: files.map((f) => relative(ROOT, f).replace(/\\/g, '/')),
      records: records.length,
      labeled: commentPreds.length,
      labeledAccounts: preds.length,
      unlabeled: records.length - commentPreds.length,
      bySource,
    },
    metrics: computeMetrics(preds),
    commentMetrics: computeMetrics(commentPreds),
    predictions: preds,
  };

  writeReport(report, args.out ?? join(ROOT, 'eval', 'results'), args.quiet);
}

const invokedDirectly = resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().catch((error: unknown) => {
    process.stderr.write(`eval failed: ${(error as Error).message}\n`);
    process.exit(1);
  });
}
