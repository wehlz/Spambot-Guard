/**
 * `npm run eval:ingest` — turn exported page snapshots into the unlabeled pool.
 *
 *   1. Drop popup "Download page snapshot (JSON)" files into
 *      eval/datasets/private/raw/ (any sub-folders; names don't matter).
 *   2. npm run eval:ingest
 *
 * Rebuilds eval/datasets/private/pool.jsonl from scratch every run (it is
 * derived; labels live in labeled-2026.jsonl and are never touched).
 * Exports of the same page are merged, comments are deduplicated by
 * (platform, thread, author hash, normalized text), every page is scored
 * with the current src/core engine, and handles are replaced by a salted
 * hash plus shape traits.
 */
import { normalizeUsername } from '../src/core';
import { isRedEligibleFlag } from '../src/core/scorer';
import {
  authorHashOf,
  dedupText,
  handleTraits,
  isMain,
  loadRawPages,
  loadSalt,
  parseFlags,
  PLATFORM_NAMES,
  PLATFORMS,
  privatePaths,
  saltedHash,
  writeJsonl,
  type PoolRecord,
  type PrivatePaths,
} from './private-data';
import { ENGINE_VERSION, scoreRawPage } from './private-score';

const PICTOGRAPHIC = /\p{Extended_Pictographic}/gu;

/** Function words that are not English (es / pt / fr / de / it / id / tr / hi-Latin). */
const NON_ENGLISH_WORDS = new Set(
  (
    'que el los las del muy pero para por una uno esto eso está gracias hola ' +
    'não nao você voce com uma isso obrigado obrigada muito ' +
    'les des une est pas avec pour merci très ' +
    'und der die das ist nicht ich mit auch danke sehr ' +
    'che non sono della grazie molto ' +
    'yang dan ini itu tidak aku kamu banget ' +
    'bir ve çok bu için teşekkürler ' +
    'hai nahi kya bhai aur yaar bahut'
  ).split(' '),
);

export function looksNonEnglish(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length >= 3) {
    const nonLatin = letters.filter((ch) => !/\p{Script=Latin}/u.test(ch)).length;
    if (nonLatin / letters.length > 0.3) return true;
  }
  const words = text.toLowerCase().match(/[\p{L}']+/gu) ?? [];
  const foreign = words.filter((w) => NON_ENGLISH_WORDS.has(w)).length;
  return foreign >= 2 && foreign / Math.max(1, words.length) >= 0.15;
}

export function looksCapsOrEmoji(text: string): boolean {
  const caps = text.length > 20 && text === text.toUpperCase() && /\p{Lu}/u.test(text);
  return caps || (text.match(PICTOGRAPHIC)?.length ?? 0) >= 3 || /(.)\1{4,}/u.test(text);
}

const clip = (s: string | null | undefined, n: number): string | undefined => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return undefined;
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export interface IngestSummary {
  files: number;
  skipped: string[];
  byPlatform: Record<string, { threads: number; comments: number; flagged: number }>;
  total: number;
}

export function ingest(paths: PrivatePaths): IngestSummary {
  const salt = loadSalt(paths);
  const { pages, skipped } = loadRawPages(paths, salt);
  const pool: PoolRecord[] = [];
  const byPlatform: IngestSummary['byPlatform'] = {};
  let files = 0;

  for (const page of pages) {
    files += page.files.length;
    const scores = scoreRawPage(page, salt);
    const textById = new Map(page.comments.filter((c) => c.commentId).map((c) => [c.commentId!, c.content ?? '']));
    // Fetched pages carry a title (labeler context only); popup exports use the subject text.
    const threadTitle = clip(page.pageTitle ?? page.primary?.content, 200);

    const records: PoolRecord[] = [];
    const seen = new Set<string>();
    for (const c of page.comments) {
      const text = c.content ?? '';
      const authorHash = authorHashOf(salt, normalizeUsername(c.username));
      const norm = dedupText(text);
      const id = saltedHash(salt, 'id', page.platform, page.threadId, authorHash, norm);
      if (seen.has(id)) continue;
      seen.add(id);
      const result = scores.get(authorHash);
      if (!result) continue;
      const handle = handleTraits(c.username, page.platform);
      const parentText = c.parentId ? clip(textById.get(c.parentId), 300) : undefined;
      records.push({
        id,
        ckey: saltedHash(salt, 'ckey', page.platform, authorHash, norm),
        platform: page.platform,
        threadId: page.threadId,
        authorHash,
        handle,
        text,
        isReply: !!c.parentId,
        ...(parentText ? { parentText } : {}),
        ...(threadTitle ? { threadTitle } : {}),
        ...(c.timestamp ? { timestamp: c.timestamp } : {}),
        score: result.trustScore,
        level: result.suspicionLevel,
        flags: result.flags,
        stratumHint: [
          ...(result.suspicionLevel !== 'low' ? ['flagged'] : []),
          ...(result.trustScore >= 40 && result.trustScore <= 79 ? ['borderline'] : []),
          ...(handle.defaultHandle ? ['default-handle'] : []),
          ...(looksNonEnglish(text) ? ['non-english'] : []),
          ...(looksCapsOrEmoji(text) ? ['caps-emoji'] : []),
        ],
        engineVersion: ENGINE_VERSION,
        source: c.source,
        surface: c.surface,
        ...(page.pageKind ? { pageKind: page.pageKind } : {}),
        ...(page.pageTitle ? { pageTitle: clip(page.pageTitle, 200)! } : {}),
        ...(c.captureLagSec !== undefined ? { captureLagSec: c.captureLagSec } : {}),
      });
    }
    // A thread where any account shows a scam mechanism or coordination.
    if (records.some((r) => r.flags.some(isRedEligibleFlag))) {
      for (const r of records) r.stratumHint.push('scam-magnet-thread');
    }

    const s = (byPlatform[page.platform] ??= { threads: 0, comments: 0, flagged: 0 });
    s.threads += 1;
    s.comments += records.length;
    s.flagged += records.filter((r) => r.level !== 'low').length;
    pool.push(...records);
  }

  writeJsonl(paths.pool, pool);
  return { files, skipped, byPlatform, total: pool.length };
}

export function formatSummary(summary: IngestSummary, paths: PrivatePaths): string {
  const lines = [`Ingested ${summary.files} snapshot file(s) → ${paths.pool}`, ''];
  lines.push('| Platform | Threads | Unique comments | Flagged by engine |', '|---|---:|---:|---:|');
  const names = [...new Set([...PLATFORMS, ...Object.keys(summary.byPlatform)])];
  for (const p of names) {
    const s = summary.byPlatform[p] ?? { threads: 0, comments: 0, flagged: 0 };
    lines.push(`| ${PLATFORM_NAMES[p] ?? p} | ${s.threads} | ${s.comments} | ${s.flagged} |`);
  }
  lines.push(`| **Total** | ${Object.values(summary.byPlatform).reduce((n, s) => n + s.threads, 0)} | ${summary.total} | ${Object.values(summary.byPlatform).reduce((n, s) => n + s.flagged, 0)} |`);
  if (summary.skipped.length > 0) lines.push('', `Skipped ${summary.skipped.length} file(s):`, ...summary.skipped.map((s) => `  - ${s}`));
  return lines.join('\n');
}

if (isMain(import.meta.url)) {
  try {
    const flags = parseFlags(process.argv.slice(2), { dir: 'string' });
    const paths = privatePaths(typeof flags.dir === 'string' ? flags.dir : undefined);
    const summary = ingest(paths);
    process.stdout.write(`${formatSummary(summary, paths)}\n`);
    if (summary.files === 0) process.stdout.write(`\nNo snapshots yet: export pages from the popup into ${paths.raw}\n`);
  } catch (error) {
    process.stderr.write(`ingest failed: ${(error as Error).message}\n`);
    process.exit(1);
  }
}
