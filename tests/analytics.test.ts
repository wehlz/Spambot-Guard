import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import {
  buildBiTables,
  COMMENT_FLAGS_COLUMNS,
  COMMENTS_SCORED_COLUMNS,
  pseudonym,
  scoreBand,
  SIGNALS_COLUMNS,
  toCsv,
  type Row,
} from '../analytics/bi_tables';
import { computeMetrics } from '../eval/metrics';
import { listJsonl, loadRecords, predict, scoreRecords } from '../eval/run';
import { SIGNAL_CATALOG } from '../src/core';

const records = loadRecords(listJsonl('eval/datasets'));
const tables = buildBiTables(scoreRecords(records), 'test-run');
const metrics = computeMetrics(predict(records));

/** Column names of `CREATE TABLE <name> (...)` in a SQL file, in order. */
function ddlColumns(file: string, table: string): string[] {
  const sql = readFileSync(file, 'utf8');
  const body = sql.match(new RegExp(`CREATE TABLE ${table} \\(([\\s\\S]*?)\\n\\);`))?.[1];
  if (!body) throw new Error(`${table} not found in ${file}`);
  return body
    .split('\n')
    .map((l) => l.replace(/--.*$/, '').trim())
    .filter(Boolean)
    .map((l) => l.split(/\s+/)[0]!);
}

describe('loader DDL matches exporter columns', () => {
  for (const file of ['analytics/load_duckdb.sql', 'analytics/load_sqlite.sql']) {
    it(`${file}: comments_scored / comment_flags / signal_catalog`, () => {
      expect(ddlColumns(file, 'comments_scored')).toEqual([...COMMENTS_SCORED_COLUMNS]);
      expect(ddlColumns(file, 'comment_flags')).toEqual([...COMMENT_FLAGS_COLUMNS]);
      expect(ddlColumns(file, 'signal_catalog')).toEqual([...SIGNALS_COLUMNS]);
    });
  }
});

describe('BI tables', () => {
  it('one fact row per record; one signal row per catalog entry', () => {
    expect(tables.comments_scored).toHaveLength(records.length);
    expect(tables.signals.map((s) => s.flag)).toEqual(SIGNAL_CATALOG.map((s) => s.flag));
  });

  it('fact/bridge/dimension tables have no empty cells (DuckDB and SQLite type them identically)', () => {
    const check = (rows: Row[], cols: readonly string[]) => {
      for (const row of rows) {
        for (const c of cols) expect(row[c] === '' || row[c] === undefined, `${c} empty`).toBe(false);
      }
    };
    check(tables.comments_scored, COMMENTS_SCORED_COLUMNS);
    check(tables.comment_flags, COMMENT_FLAGS_COLUMNS);
    check(tables.signals, SIGNALS_COLUMNS);
  });

  it('threshold curve at the shipped thresholds equals the eval harness', () => {
    const at = (t: number) => tables.threshold_curve.find((r) => r.platform === 'ALL' && r.threshold === t)!;
    for (const [t, id] of [[40, 'likely-automated'], [70, 'caution-or-worse']] as const) {
      const m = metrics.thresholds.find((x) => x.threshold === id)!.overall;
      expect(at(t)).toMatchObject({ tp: m.tp, fp: m.fp, fn: m.fn, tn: m.tn, is_shipped_threshold: 1 });
    }
  });

  it('flag performance (ALL) agrees with eval per-flag counts', () => {
    for (const f of metrics.flags) {
      const row = tables.flag_performance.find((r) => r.platform === 'ALL' && r.flag === f.flag)!;
      expect(row, f.flag).toBeDefined();
      expect([row.fires_on_bots, row.fires_on_humans]).toEqual([f.onBots, f.onHumans]);
    }
  });

  it('includes signals that never fired (for LEFT JOIN / dead-rule analysis)', () => {
    const silent = tables.flag_performance.filter((r) => r.platform === 'ALL' && r.fires === 0);
    expect(silent.map((r) => r.flag)).toContain('Account less than 7 days old');
  });

  it('pseudonyms are stable, platform-scoped and never the raw name', () => {
    expect(pseudonym('reddit', 'u/Alice')).toBe(pseudonym('reddit', 'alice'));
    expect(pseudonym('reddit', 'alice')).not.toBe(pseudonym('youtube', 'alice'));
    expect(pseudonym('reddit', null)).toBe('none');
    const csv = toCsv(COMMENTS_SCORED_COLUMNS, tables.comments_scored);
    expect(csv).not.toContain('@moviebuff');
  });

  it('score bands follow the badge thresholds', () => {
    expect([0, 19, 20, 39, 40, 69, 70, 89, 90, 100].map((t) => scoreBand(t).label)).toEqual([
      '0-19', '0-19', '20-39', '20-39', '40-69', '40-69', '70-89', '70-89', '90-100', '90-100',
    ]);
  });

  it('CSV quoting follows RFC 4180', () => {
    expect(toCsv(['a', 'b'], [{ a: 'x, "y"', b: 'line\nbreak' }, { a: 1, b: '' }])).toBe(
      'a,b\n"x, ""y""","line\nbreak"\n1,\n',
    );
  });
});

/** node:sqlite ships unflagged from Node 22.13; skip on older runtimes. */
function loadSqlite(): { DatabaseSync: new (path: string) => SqliteDb } | null {
  try {
    return createRequire(import.meta.url)('node:sqlite');
  } catch {
    return null;
  }
}
interface SqliteDb {
  exec(sql: string): void;
  prepare(sql: string): { run(...v: unknown[]): unknown; all(): Record<string, unknown>[] };
}
const sqlite = loadSqlite();

describe.skipIf(!sqlite)('schema_and_queries.sql executes on SQLite', () => {
  // skipIf still collects this body, so it must not touch SQLite when absent.
  if (!sqlite) return;
  const db = new sqlite.DatabaseSync(':memory:');
  // DDL from the real loader (dot-commands removed), rows from the exporter.
  db.exec(
    readFileSync('analytics/load_sqlite.sql', 'utf8')
      .split('\n')
      .filter((l) => !l.startsWith('.'))
      .join('\n'),
  );
  const insert = (table: string, cols: readonly string[], rows: Row[]) => {
    const stmt = db.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
    for (const r of rows) stmt.run(...cols.map((c) => r[c]));
  };
  insert('comments_scored', COMMENTS_SCORED_COLUMNS, tables.comments_scored);
  insert('comment_flags', COMMENT_FLAGS_COLUMNS, tables.comment_flags);
  insert('signal_catalog', SIGNALS_COLUMNS, tables.signals);

  const sql = readFileSync('analytics/schema_and_queries.sql', 'utf8');
  const [preamble, ...parts] = sql.split(/^-- @query (\w+)\s*$/m);
  db.exec(preamble!);
  const queries = new Map<string, string>();
  for (let i = 0; i < parts.length; i += 2) queries.set(parts[i]!, parts[i + 1]!);

  it('defines the five risk-analytics questions', () => {
    expect([...queries.keys()]).toEqual([
      'q1_platform_flag_trigger_rates',
      'q2_signal_precision_and_human_fpr',
      'q3_score_distribution_buckets',
      'q4_top_false_positive_culprits',
      'q5_threshold_sensitivity',
    ]);
  });

  const run = (name: string) => db.prepare(queries.get(name)!.trim().replace(/;\s*$/, '')).all();

  it('Q1 covers every platform × signal (LEFT JOIN keeps silent signals)', () => {
    const platforms = new Set(tables.comments_scored.map((c) => c.platform)).size;
    expect(run('q1_platform_flag_trigger_rates')).toHaveLength(platforms * SIGNAL_CATALOG.length);
  });

  it('Q2 per-signal human hits equal the exporter', () => {
    for (const row of run('q2_signal_precision_and_human_fpr')) {
      const exp = tables.flag_performance.find((r) => r.platform === 'ALL' && r.flag === row.flag)!;
      expect(row.fires_on_humans, String(row.flag)).toBe(exp.fires_on_humans);
    }
  });

  it('Q3 shares sum to 1 per label', () => {
    const rows = run('q3_score_distribution_buckets');
    for (const label of ['bot', 'human']) {
      const last = rows.filter((r) => r.label === label).at(-1)!;
      expect(last.cumulative_share_at_or_below).toBeCloseTo(1, 4);
    }
  });

  it('Q4 returns only humans, at most 5 per platform', () => {
    const rows = run('q4_top_false_positive_culprits');
    const ids = new Set(tables.comments_scored.filter((c) => c.is_bot === 0).map((c) => c.record_id));
    expect(rows.every((r) => ids.has(String(r.record_id)) && Number(r.culprit_rank) <= 5)).toBe(true);
  });

  it('Q5 matches threshold_curve.csv at the shipped thresholds', () => {
    const rows = run('q5_threshold_sensitivity');
    for (const t of [40, 70]) {
      const sqlRow = rows.find((r) => r.threshold === t)!;
      const csvRow = tables.threshold_curve.find((r) => r.platform === 'ALL' && r.threshold === t)!;
      expect([sqlRow.tp, sqlRow.fp, sqlRow.fn, sqlRow.tn]).toEqual([csvRow.tp, csvRow.fp, csvRow.fn, csvRow.tn]);
    }
  });
});
