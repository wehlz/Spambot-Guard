/**
 * `npm run eval:split` — 60 / 20 / 20 train / val / holdout, grouped by thread.
 *
 * - Uses the latest label per comment from labeled-2026.jsonl; "uncertain"
 *   is left out.
 * - Group split: every comment of a thread (page) lands in ONE split, so no
 *   page, reply chain or campaign on it can leak between train and holdout.
 *   Thread ids are refreshed from pool.jsonl, so exports merged after
 *   labeling are still grouped together.
 * - Stratified as closely as the groups allow: threads are placed largest
 *   first into the split that most needs their platform × label mix.
 * - holdout.jsonl is FROZEN once written. Later runs keep it untouched and
 *   only re-split train / val (75 / 25 of the rest); new labels from a
 *   holdout thread are held back rather than leaked into train.
 *   `--force` rebuilds everything, holdout included.
 * - The holdout only ever holds human-verified labels (human, human_gold,
 *   human_audit). Threads are placed by their human labels alone; unreviewed
 *   `llm_agreed` rows follow their thread into train / val, are held back
 *   when their thread is in the holdout, and LLM-only threads go to train /
 *   val. A human label of a comment always beats an llm_agreed one.
 * - The holdout reflects what users actually see. Off-surface rows (Steam
 *   store reviews) and Arctic Shift comments captured less than
 *   --min-capture-lag seconds (default 3600) after posting, which may predate
 *   moderation, never enter it; they train like llm_agreed rows do.
 * - val.jsonl is human-verified only: llm_agreed rows train, or are held
 *   back when their thread is in val or the holdout.
 * - --train-threads accepts comma-separated pool thread ids or source video
 *   ids. Matching threads are pinned to train and can never enter holdout.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import {
  isHumanVerified,
  isMain,
  labelsByCkey,
  loadRawPages,
  loadSalt,
  parseFlags,
  PLATFORM_NAMES,
  privatePaths,
  readJsonl,
  seededRandom,
  shuffle,
  writeJsonl,
  type LabeledRecord,
  type PoolRecord,
  type PrivatePaths,
  type SplitRecord,
} from './private-data';

type SplitName = SplitRecord['split'];

export interface SplitOptions {
  seed: number;
  force: boolean;
  /** A fresh holdout is frozen for good: refuse below this many usable labels. */
  minLabels: number;
  allowSmall: boolean;
  /** Arctic Shift comments captured sooner than this after posting stay out of the holdout. */
  minCaptureLagSec?: number;
  /** Resolved pool thread ids that must stay in train. */
  trainThreads?: string[];
}

export const DEFAULT_MIN_CAPTURE_LAG_SEC = 3600;
/** Threads inspected while designing the v1.2 self-reply rule are training data, never holdout. */
export const DEFAULT_TRAIN_THREAD_SELECTORS = ['795tKU5Zxu8', 'Ooiv2-tHNaU'] as const;

export const DEFAULT_SPLIT: SplitOptions = {
  seed: 2026,
  force: false,
  minLabels: 1000,
  allowSmall: false,
  minCaptureLagSec: DEFAULT_MIN_CAPTURE_LAG_SEC,
};

export type HoldoutExclusion = 'llm_agreed' | 'off-surface' | 'early-capture';

/** Why a labeled row may not enter the holdout (null = eligible). */
export function holdoutExclusion(
  r: Pick<LabeledRecord, 'labelSource' | 'surface' | 'source' | 'captureLagSec'>,
  minCaptureLagSec = DEFAULT_MIN_CAPTURE_LAG_SEC,
): HoldoutExclusion | null {
  if (!isHumanVerified(r)) return 'llm_agreed';
  if ((r.surface ?? 'on-surface') === 'off-surface') return 'off-surface';
  if (r.source === 'arctic-shift' && (r.captureLagSec ?? 0) < minCaptureLagSec) return 'early-capture';
  return null;
}

export interface SplitManifest {
  createdAt: string;
  holdoutFrozenAt: string;
  seed: number;
  holdoutSha256: string;
  /** split → "platform/label" → count */
  counts: Record<SplitName, Record<string, number>>;
  threads: Record<SplitName, number>;
  /** New labels from frozen holdout threads, kept out of train / val. */
  heldBack: number;
  /** Unreviewed llm_agreed rows whose thread is in val or the holdout: used nowhere. */
  llmHeldBack: number;
  /** Human rows that may not enter the holdout (off-surface, early capture) whose thread is in it. */
  ineligibleHeldBack: number;
  minCaptureLagSec: number;
  /** split → labelSource → count */
  labelSources: Record<SplitName, Record<string, number>>;
  /** Resolved pool thread ids pinned to train. */
  trainThreads: string[];
}

export interface SplitResult {
  splits: Record<SplitName, SplitRecord[]>;
  manifest: SplitManifest;
  holdoutWritten: boolean;
}

const cellOf = (r: LabeledRecord) => `${r.platform}/${r.label}`;
const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

/** Resolve pool thread ids directly, or public source ids found in raw snapshot filenames. */
export function resolveTrainThreadSelectors(paths: PrivatePaths, selectors: string[]): string[] {
  const wanted = [...new Set(selectors.map((s) => s.trim()).filter(Boolean))];
  if (wanted.length === 0) return [];
  const poolThreads = new Set(readJsonl<PoolRecord>(paths.pool).map((r) => r.threadId));
  const pages = loadRawPages(paths, loadSalt(paths, false)).pages;
  const resolved = new Set<string>();
  for (const selector of wanted) {
    if (poolThreads.has(selector)) {
      resolved.add(selector);
      continue;
    }
    const matches = new Set(
      pages
        .filter((p) => p.files.some((file) => basename(file, '.json').includes(selector)))
        .map((p) => p.threadId)
        .filter((threadId) => poolThreads.has(threadId)),
    );
    if (matches.size === 0) throw new Error(`--train-threads selector ${selector} did not match a pool thread or raw snapshot filename`);
    if (matches.size > 1) throw new Error(`--train-threads selector ${selector} matched more than one pool thread; use an exact thread id`);
    resolved.add([...matches][0]!);
  }
  return [...resolved].sort();
}

/** Assign whole groups to splits, largest first, where their cell mix is most needed. */
export function assignGroups(
  groups: LabeledRecord[][],
  targets: Partial<Record<SplitName, number>>,
  seed: number,
): Map<LabeledRecord[], SplitName> {
  const names = Object.keys(targets) as SplitName[];
  const total = new Map<string, number>();
  for (const g of groups) for (const r of g) total.set(cellOf(r), (total.get(cellOf(r)) ?? 0) + 1);
  const all = groups.reduce((n, g) => n + g.length, 0);
  const counts = new Map<SplitName, Map<string, number>>(names.map((n) => [n, new Map()]));
  const sizes = new Map<SplitName, number>(names.map((n) => [n, 0]));

  const ordered = shuffle(groups, seededRandom(seed)).sort((a, b) => b.length - a.length);
  const out = new Map<LabeledRecord[], SplitName>();
  for (const g of ordered) {
    const mix = new Map<string, number>();
    for (const r of g) mix.set(cellOf(r), (mix.get(cellOf(r)) ?? 0) + 1);
    let best = names[0]!;
    let bestScore = -Infinity;
    for (const name of names) {
      const target = targets[name]!;
      // Need for this group's cells (share-of-cell still missing), then overall size need.
      let need = 0;
      for (const [cell, n] of mix) {
        const t = total.get(cell)!;
        need += (n / g.length) * (target - (counts.get(name)!.get(cell) ?? 0) / t);
      }
      const sizeNeed = target - sizes.get(name)! / all;
      const score = need + 0.25 * sizeNeed;
      if (score > bestScore) {
        bestScore = score;
        best = name;
      }
    }
    out.set(g, best);
    sizes.set(best, sizes.get(best)! + g.length);
    for (const [cell, n] of mix) counts.get(best)!.set(cell, (counts.get(best)!.get(cell) ?? 0) + n);
  }
  return out;
}

export function buildSplits(paths: PrivatePaths, options: SplitOptions, now = new Date()): SplitResult {
  const holdoutFile = join(paths.splits, 'holdout.jsonl');
  const manifestFile = join(paths.splits, 'manifest.json');
  const frozen = existsSync(holdoutFile) && !options.force;

  const minLag = options.minCaptureLagSec ?? DEFAULT_MIN_CAPTURE_LAG_SEC;
  // Latest label per comment (humans beat llm_agreed); thread ids and provenance refreshed from the pool.
  const pool = new Map(readJsonl<PoolRecord>(paths.pool).map((r) => [r.ckey, r]));
  const poolThreads = new Set([...pool.values()].map((r) => r.threadId));
  const trainThreads = new Set(options.trainThreads ?? []);
  const missingTrainThreads = [...trainThreads].filter((threadId) => !poolThreads.has(threadId));
  if (missingTrainThreads.length > 0) throw new Error(`pinned train thread(s) are absent from the pool: ${missingTrainThreads.join(', ')}`);
  const refresh = <T extends LabeledRecord>(r: T): T => {
    const p = pool.get(r.ckey);
    if (!p) return r;
    return {
      ...r,
      threadId: p.threadId,
      ...(p.source !== undefined ? { source: p.source } : {}),
      ...(p.surface !== undefined ? { surface: p.surface } : {}),
      ...(p.captureLagSec !== undefined ? { captureLagSec: p.captureLagSec } : {}),
      ...(p.pageKind !== undefined ? { pageKind: p.pageKind } : {}),
    };
  };
  const poolThread = new Map([...pool.values()].map((r) => [r.ckey, r.threadId]));
  const usable = [...labelsByCkey(paths.labeled).values()].map(refresh).filter((r) => r.label === 'human' || r.label === 'bot');
  if (usable.length === 0) throw new Error(`no human / bot labels in ${paths.labeled}: run \`npm run eval:label\` first`);
  const eligible = (r: LabeledRecord) => holdoutExclusion(r, minLag) === null;
  const eligibleCount = usable.filter(eligible).length;
  if (!frozen && eligibleCount < options.minLabels && !options.allowSmall) {
    throw new Error(
      `only ${eligibleCount} holdout-eligible (human-verified, on-surface) human / bot labels: the holdout is frozen once written, ` +
        `so split after labeling at least ${options.minLabels} (or pass --allow-small for a throwaway split, then --force later)`,
    );
  }

  let holdout: SplitRecord[] = [];
  let heldBack = 0;
  let rest = usable;
  let holdoutFrozenAt = now.toISOString();
  if (frozen) {
    holdout = readJsonl<SplitRecord>(holdoutFile).map(refresh);
    const contaminated = [...new Set(holdout.filter((r) => trainThreads.has(r.threadId)).map((r) => r.threadId))];
    if (contaminated.length > 0) {
      throw new Error(`frozen holdout contains ${contaminated.length} thread(s) pinned to train: rebuild it with --force`);
    }
    const unreviewed = holdout.filter((r) => !isHumanVerified(r)).length;
    if (unreviewed > 0) {
      throw new Error(`${holdoutFile} holds ${unreviewed} unreviewed llm_agreed row(s): rebuild it with --force`);
    }
    const ineligible = holdout.filter((r) => !eligible(r)).length;
    if (ineligible > 0) {
      throw new Error(`${holdoutFile} holds ${ineligible} off-surface or early-capture row(s): rebuild it with --force`);
    }
    const holdoutKeys = new Set(holdout.map((r) => r.ckey));
    // Old and current thread ids of every holdout comment are off-limits.
    const holdoutThreads = new Set(holdout.flatMap((r) => [r.threadId, poolThread.get(r.ckey) ?? r.threadId]));
    rest = usable.filter((r) => !holdoutKeys.has(r.ckey));
    const before = rest.length;
    rest = rest.filter((r) => !holdoutThreads.has(r.threadId));
    heldBack = before - rest.length;
    if (existsSync(manifestFile)) {
      holdoutFrozenAt = (JSON.parse(readFileSync(manifestFile, 'utf8')) as SplitManifest).holdoutFrozenAt ?? holdoutFrozenAt;
    }
  }

  // Threads are placed by their holdout-eligible labels only.
  const groupBy = (rows: LabeledRecord[]) => {
    const m = new Map<string, LabeledRecord[]>();
    for (const r of rows) m.set(r.threadId, [...(m.get(r.threadId) ?? []), r]);
    return [...m.values()];
  };
  const allHumanGroups = groupBy(rest.filter(eligible));
  const pinnedHumanGroups = allHumanGroups.filter((g) => trainThreads.has(g[0]!.threadId));
  const humanGroups = allHumanGroups.filter((g) => !trainThreads.has(g[0]!.threadId));
  const targets: Partial<Record<SplitName, number>> = frozen ? { train: 0.75, val: 0.25 } : { train: 0.6, val: 0.2, holdout: 0.2 };
  const assignment = assignGroups(humanGroups, targets, options.seed);

  const splits: Record<SplitName, SplitRecord[]> = { train: [], val: [], holdout: frozen ? holdout : [] };
  const threadSplit = new Map<string, SplitName>();
  for (const r of holdout) threadSplit.set(r.threadId, 'holdout');
  for (const threadId of trainThreads) threadSplit.set(threadId, 'train');
  for (const g of pinnedHumanGroups) for (const r of g) splits.train.push({ ...r, split: 'train' });
  for (const g of humanGroups) {
    const split = assignment.get(g)!;
    for (const r of g) {
      splits[split].push({ ...r, split });
      threadSplit.set(r.threadId, split);
    }
  }

  // Human rows that may not enter the holdout: follow their thread into train / val.
  let ineligibleHeldBack = 0;
  const humanOnlyIneligible: LabeledRecord[] = [];
  for (const r of rest.filter((x) => isHumanVerified(x) && !eligible(x))) {
    const split = threadSplit.get(r.threadId);
    if (split === 'holdout') ineligibleHeldBack++;
    else if (split) splits[split].push({ ...r, split });
    else humanOnlyIneligible.push(r);
  }
  const ineligibleGroups = groupBy(humanOnlyIneligible);
  const ineligibleAssignment = assignGroups(ineligibleGroups, { train: 0.75, val: 0.25 }, options.seed + 1);
  for (const g of ineligibleGroups) {
    const split = ineligibleAssignment.get(g)!;
    for (const r of g) {
      splits[split].push({ ...r, split });
      threadSplit.set(r.threadId, split);
    }
  }

  // Unreviewed llm_agreed rows: train only (val and holdout stay human-verified).
  let llmHeldBack = 0;
  for (const r of rest.filter((x) => !isHumanVerified(x))) {
    const split = threadSplit.get(r.threadId);
    if (split === 'val' || split === 'holdout') llmHeldBack++;
    else splits.train.push({ ...r, split: 'train' });
  }

  // Invariants: the holdout is human-verified and on-surface; val is human-verified.
  const leaked = splits.holdout.filter((r) => !eligible(r)).length;
  if (leaked > 0) throw new Error(`internal error: ${leaked} ineligible row(s) would enter the holdout`);
  if (splits.val.some((r) => !isHumanVerified(r))) throw new Error('internal error: an llm_agreed row would enter val');

  // Invariant: a thread lives in exactly one split.
  const owner = new Map<string, SplitName>();
  for (const name of ['train', 'val', 'holdout'] as const) {
    for (const r of splits[name]) {
      const prev = owner.get(r.threadId);
      if (prev && prev !== name) throw new Error(`thread ${r.threadId} would be in both ${prev} and ${name}`);
      owner.set(r.threadId, name);
    }
  }

  mkdirSync(paths.splits, { recursive: true });
  writeJsonl(join(paths.splits, 'train.jsonl'), splits.train);
  writeJsonl(join(paths.splits, 'val.jsonl'), splits.val);
  if (!frozen) writeJsonl(holdoutFile, splits.holdout);

  const counts = {} as SplitManifest['counts'];
  const threads = {} as SplitManifest['threads'];
  const labelSources = {} as SplitManifest['labelSources'];
  for (const name of ['train', 'val', 'holdout'] as const) {
    counts[name] = {};
    labelSources[name] = {};
    for (const r of splits[name]) {
      counts[name][cellOf(r)] = (counts[name][cellOf(r)] ?? 0) + 1;
      const src = r.labelSource ?? 'human';
      labelSources[name][src] = (labelSources[name][src] ?? 0) + 1;
    }
    threads[name] = new Set(splits[name].map((r) => r.threadId)).size;
  }
  const manifest: SplitManifest = {
    createdAt: now.toISOString(),
    holdoutFrozenAt,
    seed: options.seed,
    holdoutSha256: sha256(holdoutFile),
    counts,
    threads,
    heldBack,
    llmHeldBack,
    ineligibleHeldBack,
    minCaptureLagSec: minLag,
    labelSources,
    trainThreads: [...trainThreads].sort(),
  };
  writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  return { splits, manifest, holdoutWritten: !frozen };
}

export function formatSplit(result: SplitResult, paths: PrivatePaths): string {
  const { manifest } = result;
  const platforms = [...new Set(Object.values(manifest.counts).flatMap((c) => Object.keys(c).map((k) => k.split('/')[0]!)))].sort();
  const cell = (s: SplitName, p: string) => `${manifest.counts[s][`${p}/human`] ?? 0} / ${manifest.counts[s][`${p}/bot`] ?? 0}`;
  const lines = [
    `Splits → ${paths.splits}`,
    result.holdoutWritten
      ? `holdout.jsonl written and FROZEN (sha256 ${manifest.holdoutSha256.slice(0, 12)}…). Later runs keep it; --force rebuilds it.`
      : `holdout.jsonl kept as frozen on ${manifest.holdoutFrozenAt} (sha256 ${manifest.holdoutSha256.slice(0, 12)}…); re-split train / val only.`,
    '',
    '| Platform (human / bot) | Train | Val | Holdout |',
    '|---|---:|---:|---:|',
    ...platforms.map((p) => `| ${PLATFORM_NAMES[p] ?? p} | ${cell('train', p)} | ${cell('val', p)} | ${cell('holdout', p)} |`),
    `| **Comments** | ${result.splits.train.length} | ${result.splits.val.length} | ${result.splits.holdout.length} |`,
    `| **Threads** | ${manifest.threads.train} | ${manifest.threads.val} | ${manifest.threads.holdout} |`,
  ];
  const llm = (s: SplitName) => manifest.labelSources?.[s]?.llm_agreed ?? 0;
  lines.push('', `llm_agreed (unreviewed) rows: train ${llm('train')} · val ${llm('val')} (always 0) · holdout ${llm('holdout')} (always 0).`);
  if (manifest.llmHeldBack > 0) {
    lines.push(`${manifest.llmHeldBack} llm_agreed row(s) sit in val / holdout threads and were left out of every split.`);
  }
  if (manifest.ineligibleHeldBack > 0) {
    lines.push(
      `${manifest.ineligibleHeldBack} off-surface / early-capture (< ${manifest.minCaptureLagSec} s) row(s) sit in holdout threads and were left out of every split.`,
    );
  }
  if (manifest.heldBack > 0) {
    lines.push('', `${manifest.heldBack} new label(s) belong to frozen holdout threads and were held back from train / val.`);
  }
  if (manifest.trainThreads.length > 0) lines.push('', `${manifest.trainThreads.length} inspected thread(s) pinned to train.`);
  return lines.join('\n');
}

if (isMain(import.meta.url)) {
  try {
    const f = parseFlags(process.argv.slice(2), {
      dir: 'string', seed: 'number', force: 'boolean', 'min-labels': 'number', 'allow-small': 'boolean', 'min-capture-lag': 'number',
      'train-threads': 'string',
    });
    const paths = privatePaths(typeof f.dir === 'string' ? f.dir : undefined);
    const selectors = typeof f['train-threads'] === 'string'
      ? f['train-threads'].split(',')
      : [...DEFAULT_TRAIN_THREAD_SELECTORS];
    const trainThreads = resolveTrainThreadSelectors(paths, selectors);
    const result = buildSplits(paths, {
      seed: (f.seed as number | undefined) ?? DEFAULT_SPLIT.seed,
      force: f.force === true,
      minLabels: (f['min-labels'] as number | undefined) ?? DEFAULT_SPLIT.minLabels,
      allowSmall: f['allow-small'] === true,
      minCaptureLagSec: (f['min-capture-lag'] as number | undefined) ?? DEFAULT_MIN_CAPTURE_LAG_SEC,
      trainThreads,
    });
    process.stdout.write(`${formatSplit(result, paths)}\n`);
  } catch (error) {
    process.stderr.write(`split failed: ${(error as Error).message}\n`);
    process.exit(1);
  }
}
