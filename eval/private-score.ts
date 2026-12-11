/**
 * Score real pages with the current src/core engine, and evaluate the
 * private labeled splits (`npm run eval -- --dataset private/splits/holdout.jsonl`).
 *
 * Scores always come from whole pages with real usernames, read from raw/
 * in memory: hashed records alone would lose username signals and page-level
 * coordination. Records whose page is no longer in raw/ fall back to the
 * score stored at ingest time (and the run says how many did).
 */
import { basename, join } from 'node:path';
import { normalizeUsername, type DetectionResult } from '../src/core';
import { collapseAccountPredictions, computeMetrics } from './metrics';
import {
  authorHashOf,
  EXTENSION_SOURCE,
  loadRawPages,
  loadSalt,
  packageVersion,
  privatePaths,
  readJsonl,
  type LabeledRecord,
  type PrivatePaths,
  type RawPage,
} from './private-data';
import { scoreRecords, type EvalReport, type LoadedRecord } from './run';
import type { Prediction } from './types';

/** Score one page exactly as the content script does: authorHash → result for that account. */
export function scoreRawPage(page: RawPage, salt: string): Map<string, DetectionResult> {
  const file = `raw::${page.threadId}`;
  const records: LoadedRecord[] = [];
  if (page.primary?.username) {
    records.push({
      id: `${page.threadId}#op`,
      file,
      pageId: page.threadId,
      platform: page.platform,
      username: page.primary.username,
      content: page.primary.content ?? null,
      ...(page.primary.handle ? { profileHandle: page.primary.handle } : {}),
      isOp: true,
      label: null,
      source: 'raw',
    });
  }
  page.comments.forEach((c, i) => {
    records.push({
      id: `${page.threadId}#${i}`,
      file,
      pageId: page.threadId,
      platform: page.platform,
      username: c.username,
      content: c.content,
      ...(c.timestamp ? { timestamp: c.timestamp } : {}),
      ...(c.links?.length ? { links: c.links } : {}),
      ...(c.threadId ? { threadId: c.threadId } : {}),
      ...(c.parentId ? { parentId: c.parentId } : {}),
      label: null,
      source: 'raw',
    });
  });
  const byAuthor = new Map<string, DetectionResult>();
  for (const { record, result } of scoreRecords(records)) {
    if (record.isOp) continue;
    byAuthor.set(authorHashOf(salt, normalizeUsername(record.username)), result);
  }
  return byAuthor;
}

export interface PrivateEvalResult {
  report: EvalReport;
  /** Per-labeled-fragment predictions used for the separate comment view. */
  commentPredictions: Prediction[];
  /** Records scored from the stored ingest-time result (page missing from raw/). */
  fromStoredScore: number;
  /** Records labeled "uncertain" (not scored). */
  uncertain: number;
}

/** Evaluate a private labeled file (labeled-2026.jsonl or a split) with the current engine. */
export function evaluatePrivateDataset(file: string, paths: PrivatePaths = privatePaths()): PrivateEvalResult {
  const salt = loadSalt(paths, false);
  const records = readJsonl<LabeledRecord>(file);
  const usable = records.filter((r) => r.label === 'human' || r.label === 'bot');
  const needed = new Set(usable.map((r) => r.threadId));
  const scored = new Map<string, Map<string, DetectionResult>>();
  for (const page of loadRawPages(paths, salt).pages) {
    if (needed.has(page.threadId)) scored.set(page.threadId, scoreRawPage(page, salt));
  }

  let fromStoredScore = 0;
  const commentPredictions: Prediction[] = usable.map((r) => {
    const live = scored.get(r.threadId)?.get(r.authorHash);
    if (!live) fromStoredScore++;
    return {
      id: r.id,
      accountKey: `${r.threadId}::${r.authorHash}`,
      label: r.label as 'bot' | 'human',
      platform: r.platform,
      // Strata stay separate: only `real-random` estimates the everyday FPR.
      source: `real-${r.stratum}`,
      trustScore: live?.trustScore ?? r.score,
      suspicionLevel: live?.suspicionLevel ?? r.level,
      flags: live?.flags ?? r.flags,
      dataSource: r.source ?? EXTENSION_SOURCE,
      pageKind: r.pageKind ?? 'unknown',
    };
  });
  const predictions = collapseAccountPredictions(commentPredictions);

  const bySource: Record<string, number> = {};
  for (const p of commentPredictions) bySource[p.source] = (bySource[p.source] ?? 0) + 1;
  const report: EvalReport = {
    generatedAt: new Date().toISOString(),
    dataset: {
      files: [basename(file)],
      records: records.length,
      labeled: commentPredictions.length,
      labeledAccounts: predictions.length,
      unlabeled: records.length - commentPredictions.length,
      bySource,
    },
    metrics: computeMetrics(predictions),
    commentMetrics: computeMetrics(commentPredictions),
    predictions,
  };
  return { report, commentPredictions, fromStoredScore, uncertain: records.length - usable.length };
}

/** Default output folder for a private dataset run: never eval/results (committed). */
export const privateResultsDir = (paths: PrivatePaths, file: string): string =>
  join(paths.results, basename(file).replace(/\.jsonl$/, ''));

export const ENGINE_VERSION = packageVersion();
