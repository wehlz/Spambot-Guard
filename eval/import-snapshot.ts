/**
 * Convert popup "Download page snapshot (JSON)" files into an unlabeled eval
 * dataset you can label by hand:
 *
 *   npm run eval:import -- ~/Downloads/spambot-guard-youtube-*.json
 *
 * Output goes to eval/datasets/private/ (git-ignored): snapshots contain
 * real usernames and comment text from public pages, so keep them out of
 * the public repo unless you decide otherwise. Then set each record's
 * "label" to "bot" or "human" and run `npm run eval`.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPageSnapshot, type PageSnapshot, type SnapshotComment } from '../src/core';
import type { EvalRecord } from './types';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function snapshotToRecords(snapshot: PageSnapshot, pageId: string): EvalRecord[] {
  const toRecord = (c: SnapshotComment, i: number, isOp: boolean): EvalRecord => ({
    id: `${pageId}#${isOp ? 'op' : i}`,
    platform: snapshot.platform,
    pageId,
    username: c.username,
    content: c.content,
    ...(c.timestamp ? { timestamp: c.timestamp } : {}),
    ...(c.threadId ? { threadId: c.threadId } : {}),
    ...(c.parentId ? { parentId: c.parentId } : {}),
    ...(isOp ? { isOp: true } : {}),
    label: null,
    source: 'snapshot',
    ...(c.score ? { hint: c.score } : {}),
  });
  return [
    ...(snapshot.primary ? [toRecord(snapshot.primary, 0, true)] : []),
    ...snapshot.comments.map((c, i) => toRecord(c, i, false)),
  ];
}

function main(): void {
  const files = process.argv.slice(2);
  if (files.length === 0) {
    process.stderr.write('Usage: npm run eval:import -- <snapshot.json> [...]\n');
    process.exit(1);
  }
  const outDir = join(ROOT, 'eval', 'datasets', 'private');
  mkdirSync(outDir, { recursive: true });

  for (const file of files) {
    const snapshot: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (!isPageSnapshot(snapshot)) {
      throw new Error(`${file}: not a Spambot Guard page snapshot`);
    }
    const pageId = `${snapshot.platform}-${snapshot.exportedAt.replace(/[:.]/g, '-')}`;
    const out = join(outDir, `${basename(file, '.json')}.jsonl`);
    if (existsSync(out)) throw new Error(`${out} already exists — refusing to overwrite labels`);
    const records = snapshotToRecords(snapshot, pageId);
    writeFileSync(out, `${records.map((r) => JSON.stringify(r)).join('\n')}\n`);
    process.stdout.write(`${file} → ${out} (${records.length} records, label them then run npm run eval)\n`);
  }
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`import failed: ${(error as Error).message}\n`);
    process.exit(1);
  }
}
