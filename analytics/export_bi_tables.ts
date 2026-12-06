/**
 * Export eval runs as flat CSVs for Power BI / Tableau / SQL.
 *
 *   npm run analytics:export [-- --data <dir>] [--out <dir>]
 *
 * Scores every record in the eval datasets (labeled AND unlabeled
 * snapshots) through the same src/core pipeline the extension runs, then
 * writes analytics/out/ (git-ignored):
 *   comments_scored.csv  comment_flags.csv  signals.csv
 *   flag_performance.csv threshold_curve.csv run_info.json
 */
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listJsonl, loadRecords, scoreRecords } from '../eval/run';
import {
  buildBiTables,
  COMMENT_FLAGS_COLUMNS,
  COMMENTS_SCORED_COLUMNS,
  FLAG_PERFORMANCE_COLUMNS,
  SIGNALS_COLUMNS,
  THRESHOLD_CURVE_COLUMNS,
  toCsv,
} from './bi_tables';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function gitCommit(): string {
  try {
    return execSync('git rev-parse --short HEAD', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return 'unknown';
  }
}

function main(): void {
  const argv = process.argv.slice(2);
  let data = join(ROOT, 'eval', 'datasets');
  let out = join(ROOT, 'analytics', 'out');
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--data') data = resolve(argv[++i] ?? '');
    else if (argv[i] === '--out') out = resolve(argv[++i] ?? '');
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }

  const files = listJsonl(data);
  if (files.length === 0) throw new Error(`No .jsonl datasets in ${data}`);
  const records = loadRecords(files);

  const generatedAt = new Date();
  const runId = generatedAt.toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const tables = buildBiTables(scoreRecords(records), runId);

  mkdirSync(out, { recursive: true });
  const write = (name: string, columns: readonly string[], rows: typeof tables.signals) => {
    writeFileSync(join(out, name), toCsv(columns, rows));
    process.stdout.write(`  ${name.padEnd(22)} ${String(rows.length).padStart(5)} rows\n`);
  };
  process.stdout.write(`Analytics export → ${relative(ROOT, out) || out}\n`);
  write('comments_scored.csv', COMMENTS_SCORED_COLUMNS, tables.comments_scored);
  write('comment_flags.csv', COMMENT_FLAGS_COLUMNS, tables.comment_flags);
  write('signals.csv', SIGNALS_COLUMNS, tables.signals);
  write('flag_performance.csv', FLAG_PERFORMANCE_COLUMNS, tables.flag_performance);
  write('threshold_curve.csv', THRESHOLD_CURVE_COLUMNS, tables.threshold_curve);

  const labeled = tables.comments_scored.filter((c) => c.is_labeled === 1).length;
  writeFileSync(
    join(out, 'run_info.json'),
    `${JSON.stringify(
      {
        run_id: runId,
        generated_at: generatedAt.toISOString(),
        git_commit: gitCommit(),
        datasets: files.map((f) => relative(ROOT, f).replace(/\\/g, '/')),
        records: records.length,
        labeled,
        unlabeled: records.length - labeled,
      },
      null,
      2,
    )}\n`,
  );
  process.stdout.write(`  run_info.json          run ${runId}\n`);
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`analytics export failed: ${(error as Error).message}\n`);
    process.exit(1);
  }
}
