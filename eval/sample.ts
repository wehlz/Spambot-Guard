/**
 * `npm run eval:sample` — build (or top up) the labeling queue.
 *
 * Two explicitly tagged strata per platform:
 *   random  uniform over the pool's comments (at most --max-per-thread per
 *           thread so one viral page can't dominate). The ONLY stratum whose
 *           human false-positive rate estimates everyday browsing.
 *   active  ranked by how much a label teaches us: borderline scores (40–79,
 *           nearest the 40 / 70 cut-offs first), anything the engine flags,
 *           scam-magnet threads, platform-default handles, non-English text
 *           and caps / emoji hard negatives. At most --active-per-thread per
 *           thread.
 *
 * Quotas count what is already labeled (human / bot) or queued, so re-running
 * after more ingests only tops the queue up. A comment that was ever labeled
 * (any label, matched by content key) is never queued again.
 */
import {
  isMain,
  latestLabels,
  parseFlags,
  PLATFORM_NAMES,
  PLATFORMS,
  privatePaths,
  readJsonl,
  seededRandom,
  shuffle,
  writeJsonl,
  type PoolRecord,
  type PrivatePaths,
  type QueueRecord,
  type Stratum,
} from './private-data';

export interface SampleOptions {
  random: number;
  active: number;
  seed: number;
  maxPerThread: number;
  activePerThread: number;
}

export const DEFAULT_SAMPLE: SampleOptions = { random: 200, active: 150, seed: 2026, maxPerThread: 20, activePerThread: 5 };

/** How much one label of this comment is worth to the active stratum (0 = not a candidate). */
export function activePriority(r: PoolRecord): number {
  const hints = new Set(r.stratumHint);
  let p = 0;
  if (hints.has('borderline')) {
    const distance = Math.min(Math.abs(r.score - 40), Math.abs(r.score - 70));
    p += 3 + Math.max(0, 1 - distance / 15);
  }
  if (hints.has('flagged')) p += 2;
  if (hints.has('default-handle')) p += 1.5;
  if (hints.has('non-english')) p += 1.5;
  if (hints.has('caps-emoji')) p += 1.5;
  if (hints.has('scam-magnet-thread')) p += 1;
  return p;
}

export interface PlatformPlan {
  available: number;
  labeled: Record<Stratum, number>;
  queued: Record<Stratum, number>;
  added: Record<Stratum, number>;
  shortfall: Record<Stratum, number>;
}

export interface SampleResult {
  queue: QueueRecord[];
  plans: Record<string, PlatformPlan>;
}

export function buildQueue(paths: PrivatePaths, options: SampleOptions = DEFAULT_SAMPLE): SampleResult {
  const pool = readJsonl<PoolRecord>(paths.pool);
  if (pool.length === 0) throw new Error(`${paths.pool} is empty: run \`npm run eval:ingest\` first`);
  const labels = [...latestLabels(paths.labeled).values()];
  const labeledKeys = new Set(labels.map((l) => l.ckey));
  const poolByKey = new Map(pool.map((r) => [r.ckey, r]));

  // Keep queued items that are still unlabeled and still in the pool (refreshed from it).
  const kept: QueueRecord[] = [];
  for (const q of readJsonl<QueueRecord>(paths.queue)) {
    const fresh = poolByKey.get(q.ckey);
    if (fresh && !labeledKeys.has(q.ckey) && !kept.some((k) => k.ckey === q.ckey)) kept.push({ ...fresh, stratum: q.stratum });
  }
  const queuedKeys = new Set(kept.map((q) => q.ckey));
  const rand = seededRandom(options.seed);

  const plans: Record<string, PlatformPlan> = {};
  const buckets: QueueRecord[][] = [];
  const platforms = [...new Set([...PLATFORMS, ...pool.map((r) => r.platform)])];

  for (const platform of platforms) {
    const zero = (): Record<Stratum, number> => ({ random: 0, active: 0 });
    const plan: PlatformPlan = { available: 0, labeled: zero(), queued: zero(), added: zero(), shortfall: zero() };
    plans[platform] = plan;

    const perThread = new Map<string, number>();
    const bump = (t: string) => perThread.set(t, (perThread.get(t) ?? 0) + 1);
    for (const l of labels) {
      if (l.platform !== platform) continue;
      if (l.label !== 'uncertain') plan.labeled[l.stratum]++;
      bump(l.threadId);
    }
    for (const q of kept) {
      if (q.platform !== platform) continue;
      plan.queued[q.stratum]++;
      bump(q.threadId);
    }

    const candidates = pool.filter((r) => r.platform === platform && !labeledKeys.has(r.ckey) && !queuedKeys.has(r.ckey));
    plan.available = candidates.length;
    const taken = new Set<string>();

    // random: uniform over comments, capped per thread.
    const randomBucket: QueueRecord[] = [];
    let need = options.random - plan.labeled.random - plan.queued.random;
    for (const r of shuffle(candidates, rand)) {
      if (need <= 0) break;
      if ((perThread.get(r.threadId) ?? 0) >= options.maxPerThread) continue;
      randomBucket.push({ ...r, stratum: 'random' });
      taken.add(r.ckey);
      bump(r.threadId);
      need--;
    }
    plan.added.random = randomBucket.length;
    plan.shortfall.random = Math.max(0, need);

    // active: highest priority first, ties broken at random, capped per thread.
    const activeBucket: QueueRecord[] = [];
    const activeThread = new Map<string, number>();
    need = options.active - plan.labeled.active - plan.queued.active;
    const ranked = shuffle(candidates.filter((r) => !taken.has(r.ckey)), rand)
      .map((r) => ({ r, p: activePriority(r) }))
      .filter((x) => x.p > 0)
      .sort((a, b) => b.p - a.p);
    for (const { r } of ranked) {
      if (need <= 0) break;
      if ((activeThread.get(r.threadId) ?? 0) >= options.activePerThread) continue;
      activeBucket.push({ ...r, stratum: 'active' });
      activeThread.set(r.threadId, (activeThread.get(r.threadId) ?? 0) + 1);
      need--;
    }
    plan.added.active = activeBucket.length;
    plan.shortfall.active = Math.max(0, need);
    buckets.push(randomBucket, activeBucket);
  }

  // New items interleaved across platforms and strata, so stopping early still leaves a balanced set.
  const fresh: QueueRecord[] = [];
  for (let i = 0; buckets.some((b) => i < b.length); i++) {
    for (const b of buckets) if (i < b.length) fresh.push(b[i]!);
  }
  return { queue: [...kept, ...fresh], plans };
}

export function formatPlans(result: SampleResult, paths: PrivatePaths): string {
  const lines = [
    `Queue → ${paths.queue} (${result.queue.length} to label)`,
    '',
    '| Platform | Pool left | Labeled random / active | Queued random / active | Added now | Short of target |',
    '|---|---:|---:|---:|---:|---:|',
  ];
  for (const [p, plan] of Object.entries(result.plans)) {
    const short = plan.shortfall.random + plan.shortfall.active;
    lines.push(
      `| ${PLATFORM_NAMES[p] ?? p} | ${plan.available} | ${plan.labeled.random} / ${plan.labeled.active} | ` +
        `${plan.queued.random + plan.added.random} / ${plan.queued.active + plan.added.active} | ` +
        `${plan.added.random + plan.added.active} | ${short > 0 ? `${short} (export more threads)` : '0'} |`,
    );
  }
  return lines.join('\n');
}

if (isMain(import.meta.url)) {
  try {
    const f = parseFlags(process.argv.slice(2), {
      dir: 'string', random: 'number', active: 'number', seed: 'number', 'max-per-thread': 'number', 'active-per-thread': 'number',
    });
    const paths = privatePaths(typeof f.dir === 'string' ? f.dir : undefined);
    const result = buildQueue(paths, {
      random: (f.random as number | undefined) ?? DEFAULT_SAMPLE.random,
      active: (f.active as number | undefined) ?? DEFAULT_SAMPLE.active,
      seed: (f.seed as number | undefined) ?? DEFAULT_SAMPLE.seed,
      maxPerThread: (f['max-per-thread'] as number | undefined) ?? DEFAULT_SAMPLE.maxPerThread,
      activePerThread: (f['active-per-thread'] as number | undefined) ?? DEFAULT_SAMPLE.activePerThread,
    });
    writeJsonl(paths.queue, result.queue);
    process.stdout.write(`${formatPlans(result, paths)}\n`);
  } catch (error) {
    process.stderr.write(`sample failed: ${(error as Error).message}\n`);
    process.exit(1);
  }
}
