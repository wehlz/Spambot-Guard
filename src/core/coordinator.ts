/**
 * Coordinated Signals – detects reply swarms, near-identical comments,
 * and burst patterns across a page.
 *
 * Evidence is tracked PER USER: each signal carries its own confidence, and
 * a user is penalized only for the signals they were actually part of.
 * Page-level `flags` / `confidence` are kept for the floating badge and logs.
 */
import type { DetectionResult, ExtractedData } from '../types';
import { hasManipulativeFraming } from './framing';
import { memo } from './memo';
import { PROTECTED_NEWS_DOMAINS } from './news-domains';
import { isPlatformDefaultHandle, normalizeUsername } from './normalize';
import { analyzeScam } from './scam';
import { extractUrls, pageHost, registrableDomain } from './urls';
import {
  buildReason,
  independentTrustOf,
  scoreHeuristics,
} from './scorer';

export type Confidence = 'low' | 'medium' | 'high';

export const SIGNAL_FLAGS = {
  duplicate: 'Near-identical comments detected',
  swarm: 'Reply swarm detected',
  burst: 'Burst activity detected',
  usernameCluster: 'Suspicious username clustering',
  vouchChain: 'Cross-account vouching handoff chain',
  advisorRing: 'Repeated-advisor testimonial ring',
  coUrl: 'Coordinated link sharing (same URL across multiple accounts)',
  coDomain: 'Coordinated domain push (multiple accounts linking same site)',
  /** Corroborative only: never fires without another coordination signal. */
  framing: 'Coordinated manipulative / shock framing',
} as const;

export type SignalKind = keyof typeof SIGNAL_FLAGS;

/**
 * Per-signal confidence — independent of what else fired on the page.
 * Timing alone never produces a signal: swarm and burst both require
 * content similarity (or templating) alongside it.
 */
export const SIGNAL_CONFIDENCE: Record<SignalKind, Confidence> = {
  duplicate: 'medium',
  swarm: 'medium',
  burst: 'high',
  usernameCluster: 'low',
  vouchChain: 'high',
  advisorRing: 'high',
  coUrl: 'medium',
  coDomain: 'medium',
  framing: 'low',
};

export const CONFIDENCE_PENALTY: Record<Confidence, number> = {
  low: 8,
  medium: 15,
  high: 25,
};

/**
 * Trust penalty per signal. Defaults to its confidence's penalty; link
 * swarms carry their own weights. Alone, each stays at or above trust 70
 * for an otherwise clean account (a single signal never turns a badge
 * yellow); two signals reach the cap.
 */
export const SIGNAL_PENALTY: Record<SignalKind, number> = {
  duplicate: CONFIDENCE_PENALTY.medium,
  swarm: CONFIDENCE_PENALTY.medium,
  burst: CONFIDENCE_PENALTY.high,
  usernameCluster: CONFIDENCE_PENALTY.low,
  /** Three distinct accounts must supply profit, vouch and targeted handoff roles. */
  vouchChain: 35,
  /**
   * The one signal that turns a clean account yellow on its own: it already
   * needs praise from every member AND a scam comment (testimonial or
   * contact handoff) inside the ring, so it is corroborated by construction.
   */
  advisorRing: 35,
  coUrl: 30,
  coDomain: 25,
  framing: 15,
};

/**
 * Shock framing only ADDS to an account that already has another
 * coordination signal, on top of the cap. On its own it scores 0: an angry
 * eyewitness typing in capitals stays clear.
 */
export const FRAMING_BONUS = SIGNAL_PENALTY.framing;

/**
 * Extra penalty per additional distinct signal on the same user. Two
 * independent signals (e.g. copypasta + reply swarm: 15 + 20) reach the cap,
 * so every participant lands at trust ≤ 65 (yellow) even with a clean
 * username; one signal alone (−8…−25) keeps an otherwise clean account green.
 */
export const MULTI_SIGNAL_BONUS = 20;
export const MAX_COORDINATION_PENALTY = 35;

export interface UserEvidence {
  signals: SignalKind[];
  confidence: Confidence;
  penalty: number;
}

export interface CoordinatedResult {
  /** Page-level flags (any signal that fired anywhere on the page). */
  flags: string[];
  /** Page-level confidence (strongest signal on the page). Display only. */
  confidence: Confidence;
  /** Normalized usernames implicated in coordinated activity */
  involvedUsernames: string[];
  /** Normalized username → the signals that user was part of. */
  userEvidence: Record<string, UserEvidence>;
}

export interface CoordinationOptions {
  /**
   * Page subject / OP (video owner, post author, tweet author). Excluded from
   * burst detection — an author replying in their own thread is normal.
   */
  opUsernames?: Array<string | null | undefined>;
}

/**
 * Coordination runs over overlapping windows of this many comments (DOM
 * order, step WINDOW_SIZE / 2), so long threads are covered end to end while
 * the pairwise checks stay bounded. The page subject (OP) joins every window.
 */
export const WINDOW_SIZE = 400;

function windows(batch: ExtractedData[], opUsers: Set<string>): ExtractedData[][] {
  if (batch.length <= WINDOW_SIZE) return [batch];
  const isOp = (d: ExtractedData) => opUsers.has(normalizeUsername(d.username));
  const ops = batch.filter(isOp);
  const rest = batch.filter((d) => !isOp(d));
  const size = WINDOW_SIZE - ops.length;
  const out: ExtractedData[][] = [];
  for (let start = 0; ; start += Math.max(1, size >> 1)) {
    out.push([...rest.slice(start, start + size), ...ops]);
    if (start + size >= rest.length) return out;
  }
}

/** Reply-swarm time window. */
const SWARM_WINDOW_MS = 60_000;

/** Burst: this many comments from one account inside this window. */
const BURST_MIN_COMMENTS = 3;
const BURST_WINDOW_MS = 5 * 60_000;

/**
 * Coordination over a page, one window per step: drive it to completion
 * synchronously (detectCoordinatedBehavior) or yield to the main thread
 * between windows (the content script).
 */
export function* coordinationSteps(
  batch: ExtractedData[],
  options: CoordinationOptions = {},
): Generator<void, CoordinatedResult> {
  const evidence = new Map<string, Set<SignalKind>>();
  const mark = (username: string | null | undefined, kind: SignalKind): void => {
    const user = normalizeUsername(username);
    if (!user) return;
    const kinds = evidence.get(user) ?? new Set<SignalKind>();
    kinds.add(kind);
    evidence.set(user, kinds);
  };
  const opUsers = new Set((options.opUsernames ?? []).map(normalizeUsername).filter(Boolean));

  if (batch.length >= 3) {
    for (const window of windows(batch, opUsers)) {
      for (const users of findDuplicateClusters(window)) users.forEach((u) => mark(u, 'duplicate'));
      for (const group of detectReplySwarms(window)) group.forEach((d) => mark(d.username, 'swarm'));
      for (const user of detectBurstActivity(window, opUsers)) mark(user, 'burst');
      for (const user of detectUsernamePatterns(window)) mark(user, 'usernameCluster');
      for (const user of detectVouchChains(window)) mark(user, 'vouchChain');
      for (const user of detectAdvisorRings(window)) mark(user, 'advisorRing');
      const links = detectLinkSwarms(window);
      links.coUrl.forEach((u) => mark(u, 'coUrl'));
      links.coDomain.forEach((u) => mark(u, 'coDomain'));
      yield;
    }
    // Shock framing only corroborates: it is added to accounts that already
    // carry a signal, never on its own.
    for (const d of batch) {
      const kinds = evidence.get(normalizeUsername(d.username));
      if (kinds && kinds.size > 0 && hasManipulativeFraming(d.content)) kinds.add('framing');
    }
  }
  return buildResult(evidence);
}

/** Coordinated-behavior signals across a batch of comments. */
export function detectCoordinatedBehavior(
  batch: ExtractedData[],
  _platform?: string,
  options: CoordinationOptions = {},
): CoordinatedResult {
  return finish(coordinationSteps(batch, options));
}

/** Run a step generator to its result. */
export function finish<T>(steps: Generator<void, T>): T {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

function buildResult(evidence: Map<string, Set<SignalKind>>): CoordinatedResult {
  const userEvidence: Record<string, UserEvidence> = {};
  const pageSignals = new Set<SignalKind>();
  let pageConfidence: Confidence = 'low';

  for (const [user, kinds] of evidence) {
    const signals = [...kinds];
    for (const k of signals) pageSignals.add(k);
    const ue = evaluateUser(signals);
    userEvidence[user] = ue;
    pageConfidence = maxConfidence(pageConfidence, ue.confidence);
  }

  const order: SignalKind[] = [
    'duplicate', 'swarm', 'burst', 'usernameCluster', 'vouchChain', 'advisorRing', 'coUrl', 'coDomain', 'framing',
  ];
  return {
    flags: order.filter((k) => pageSignals.has(k)).map((k) => SIGNAL_FLAGS[k]),
    confidence: pageConfidence,
    involvedUsernames: Object.keys(userEvidence),
    userEvidence,
  };
}

/** Confidence + penalty for one user from only that user's own signals. */
function evaluateUser(signals: SignalKind[]): UserEvidence {
  // Framing is corroborative: it never counts as an independent signal,
  // never raises confidence and never fires alone.
  const core = signals.filter((s) => s !== 'framing');
  const framing = core.length > 0 && signals.includes('framing');
  let confidence: Confidence = 'low';
  let base = 0;
  for (const s of core) {
    confidence = maxConfidence(confidence, SIGNAL_CONFIDENCE[s]);
    base = Math.max(base, SIGNAL_PENALTY[s]);
  }
  // Independent signals corroborate each other: bump one level.
  if (core.length >= 2) {
    confidence = confidence === 'low' ? 'medium' : 'high';
  }
  const penalty =
    Math.min(MAX_COORDINATION_PENALTY, base + MULTI_SIGNAL_BONUS * Math.max(0, core.length - 1)) +
    (framing ? FRAMING_BONUS : 0);
  return { signals: framing ? [...core, 'framing'] : core, confidence, penalty };
}

/**
 * Merge coordinated flags into per-username detection results.
 * Each account is penalized only by its OWN evidence; accounts with no
 * evidence are left untouched (page-level confidence never bleeds over).
 */
export function applyCoordinatedFlags(
  detectionMap: Map<string, DetectionResult>,
  coordinated: CoordinatedResult,
): Map<string, DetectionResult> {
  if (coordinated.involvedUsernames.length === 0) {
    return detectionMap;
  }

  for (const [key, result] of detectionMap) {
    // Never penalize the same result twice (rescans rebuild the map, but
    // the primary result can persist across cycles).
    if (result.coordinated) continue;

    const username = normalizeUsername(result.data?.username ?? key);
    const ue = coordinated.userEvidence[username];
    if (!ue) continue;

    detectionMap.set(key, applyEvidence(result, ue));
  }
  return detectionMap;
}

function applyEvidence(result: DetectionResult, ue: UserEvidence): DetectionResult {
  const userFlags = ue.signals.map((s) => SIGNAL_FLAGS[s]);
  const mergedFlags = [...new Set([...result.flags, ...userFlags])];
  const trustScore = Math.max(0, independentTrustOf(result) - ue.penalty);
  const scored = scoreHeuristics({
    score: 100 - trustScore,
    flags: mergedFlags,
  });

  return {
    ...result,
    trustScore: scored.trustScore,
    suspicionLevel: scored.suspicionLevel,
    recommendation:
      scored.suspicionLevel === 'low'
        ? `Part of coordinated activity on this page (${ue.confidence} confidence).`
        : `Coordinated activity detected (${ue.confidence} confidence). ${scored.recommendation}`,
    flags: mergedFlags,
    reason: buildReason(mergedFlags, scored.trustScore),
    coordinated: true,
    details: {
      ...result.details,
      heuristicScore: scored.trustScore,
      behaviorScore: 100 - ue.penalty,
      independentTrust: scored.independentTrust,
    },
  };
}

/**
 * Apply coordinated flags to a single (floating badge) result.
 * If the subject has no evidence of their own, page-level awareness is
 * surfaced as "Page: …" flags without changing their score.
 */
export function enrichWithCoordination(
  result: DetectionResult,
  coordinated: CoordinatedResult,
): DetectionResult {
  if (coordinated.flags.length === 0 || result.coordinated) return result;

  const username = normalizeUsername(result.data?.username ?? '');
  const ue = username ? coordinated.userEvidence[username] : undefined;
  if (ue) return applyEvidence(result, ue);

  const pageFlags = [...new Set([...result.flags, ...coordinated.flags.map((f) => `Page: ${f}`)])];
  return {
    ...result,
    flags: pageFlags,
    reason: buildReason(pageFlags, result.trustScore),
  };
}

/** Near-duplicate clustering thresholds. */
const DUPLICATE_SIMILARITY = 0.7;
/** Short popular reactions ("this aged well", "first!") are not templates. */
const DUPLICATE_MIN_TOKENS = 8;
/** A copy shared by two people is a coincidence; three+ is a campaign signal. */
const DUPLICATE_MIN_ACCOUNTS = 3;

/**
 * Lowercased word tokens with punctuation stripped ("Video!" → "video").
 * NFKC folds full-width / stylized letters that spammers use to dodge
 * exact matching.
 */
export const tokenize = memo(computeTokens);

function computeTokens(text: string): string[] {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}'\s]+/gu, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^'+|'+$/g, ''))
    .filter(Boolean);
}

/**
 * Groups of near-identical comments (single-link clustering at
 * DUPLICATE_SIMILARITY) that span ≥3 distinct accounts. Comments shorter
 * than DUPLICATE_MIN_TOKENS never participate.
 */
function findDuplicateClusters(dataBatch: ExtractedData[]): string[][] {
  const eligible = dataBatch
    .map((d) => ({ user: normalizeUsername(d.username), text: d.content ?? '' }))
    .filter((e) => e.user && tokenize(e.text).length >= DUPLICATE_MIN_TOKENS)
    .map((e) => ({ user: e.user, set: wordSetOf(e.text) }))
    .filter((e) => e.set.size > 0);

  const parent = eligible.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };

  forEachSimilarPair(
    eligible.map((e) => e.set),
    DUPLICATE_SIMILARITY,
    (i, j) => find(i) === find(j),
    (i, j) => {
      parent[find(i)] = find(j);
    },
  );

  const clusters = new Map<number, Set<string>>();
  eligible.forEach((e, i) => {
    const root = find(i);
    const users = clusters.get(root) ?? new Set<string>();
    users.add(e.user);
    clusters.set(root, users);
  });

  return [...clusters.values()]
    .filter((users) => users.size >= DUPLICATE_MIN_ACCOUNTS)
    .map((users) => [...users]);
}

/** Jaccard similarity of word sets (punctuation/case-insensitive). */
export function calculateSimilarity(a: string, b: string): number {
  return setSimilarity(wordSetOf(a), wordSetOf(b));
}

/** Word set used for similarity: 1–2 letter function words ("a", "is") inflate overlap. */
const wordSetOf = memo((text: string) => new Set(tokenize(text).filter((w) => w.length > 2)));
const NO_WORDS: ReadonlySet<string> = new Set();

function setSimilarity(wordsA: ReadonlySet<string>, wordsB: ReadonlySet<string>): number {
  if (wordsA.size === 0 || wordsB.size === 0) return 0;

  let intersection = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) intersection += 1;
  }
  const union = wordsA.size + wordsB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

/**
 * Calls `onPair(i, j)` (i < j) for every pair of non-empty sets with
 * Jaccard ≥ `threshold`: the same pairs an all-pairs loop finds, without
 * comparing them all. Prefix filtering (AllPairs): with tokens in one global
 * rarest-first order, two sets that reach the threshold must share a token
 * among the first |S| − ⌈threshold·|S|⌉ + 1 tokens of each, so only pairs
 * sharing such a token are compared. `skip(i, j)` drops a candidate before
 * the comparison (e.g. already in one cluster).
 */
export function forEachSimilarPair(
  sets: ReadonlyArray<ReadonlySet<string>>,
  threshold: number,
  skip: (i: number, j: number) => boolean,
  onPair: (i: number, j: number) => void,
): void {
  const df = new Map<string, number>();
  for (const set of sets) for (const w of set) df.set(w, (df.get(w) ?? 0) + 1);
  const order = (a: string, b: string) => df.get(a)! - df.get(b)! || (a < b ? -1 : a > b ? 1 : 0);

  const index = new Map<string, number[]>();
  const seen = new Int32Array(sets.length).fill(-1);
  sets.forEach((set, j) => {
    if (set.size === 0) return;
    // The epsilon keeps 0.7 × 10 = 7.000000000000001 from rounding the overlap up.
    const minOverlap = Math.max(1, Math.ceil(threshold * set.size - 1e-9));
    const prefix = [...set].sort(order).slice(0, set.size - minOverlap + 1);
    for (const w of prefix) {
      for (const i of index.get(w) ?? []) {
        if (seen[i] === j) continue;
        seen[i] = j;
        const other = sets[i]!;
        // Jaccard ≤ min/max size: skip pairs that cannot reach the threshold.
        if (Math.min(other.size, set.size) < threshold * Math.max(other.size, set.size)) continue;
        if (skip(i, j)) continue;
        if (setSimilarity(other, set) >= threshold) onPair(i, j);
      }
    }
    for (const w of prefix) {
      const list = index.get(w);
      if (list) list.push(j);
      else index.set(w, [j]);
    }
  });
}

interface TimedItem {
  item: ExtractedData;
  index: number;
  t: number;
}

/** Items whose timestamps are precise enough for a window of `windowMs`. */
function preciselyTimed(dataBatch: ExtractedData[], windowMs: number): TimedItem[] {
  const timed: TimedItem[] = [];
  dataBatch.forEach((item, index) => {
    const parsed = parseTimestamp(item.timestamp);
    // A "3 hours ago" label only says the comment is somewhere inside a
    // one-hour bucket — it cannot place comments within a 60 s window.
    // Minute-level labels ("1 minute ago") DO qualify for a 60 s window, so
    // swarms caught live on YouTube (relative labels only) still register.
    if (parsed && parsed.precisionMs <= windowMs) {
      timed.push({ item, index, t: parsed.t });
    }
  });
  return timed.sort((a, b) => a.t - b.t);
}

/**
 * Detect reply swarms without mutating the input batch.
 * Uses timestamps only when they are precise; otherwise uses adjacent
 * DOM-order clusters of highly similar comments.
 */
function detectReplySwarms(dataBatch: ExtractedData[]): ExtractedData[][] {
  const groups: ExtractedData[][] = [];
  const used = new Set<number>();
  const timed = preciselyTimed(dataBatch, SWARM_WINDOW_MS);

  let i = 0;
  while (i < timed.length) {
    const cluster = [timed[i]!];
    let j = i + 1;
    while (
      j < timed.length &&
      timed[j]!.t - cluster[0]!.t < SWARM_WINDOW_MS
    ) {
      cluster.push(timed[j]!);
      j += 1;
    }
    // Timing alone is how busy threads look (a viral post gets dozens of
    // distinct replies a minute). Only the SIMILAR subset of a time cluster,
    // spanning ≥3 accounts, is a swarm.
    if (cluster.length >= 4) {
      for (const members of similarSubgroups(cluster.map((c) => c.item))) {
        groups.push(members.map((m) => cluster[m]!.item));
        for (const m of members) used.add(cluster[m]!.index);
      }
    }
    i = Math.max(j, i + 1);
  }

  // DOM-order fallback: sliding window of 5 comments with high pairwise similarity
  if (groups.length === 0) {
    const windowSize = 5;
    for (let start = 0; start <= dataBatch.length - windowSize; start++) {
      if (used.has(start)) continue;
      const windowItems = dataBatch.slice(start, start + windowSize);
      const users = new Set(
        windowItems.map((d) => normalizeUsername(d.username ?? '')).filter(Boolean),
      );
      if (users.size < 3) continue;

      // Only the similar comments themselves, spanning ≥3 DISTINCT accounts,
      // are a swarm — one account's own repeats are burst evidence, and the
      // unrelated neighbours in the window are not implicated. Same length
      // floor as duplicate detection: runs of short reactions are human.
      const subgroups = similarSubgroups(windowItems, DUPLICATE_MIN_TOKENS, 0.55);
      if (subgroups.length > 0) {
        for (const members of subgroups) groups.push(members.map((m) => windowItems[m]!));
        break; // one DOM-order swarm signal is enough
      }
    }
  }

  return groups;
}

/** Content floor/threshold for timing-backed signals (swarm, burst). */
const TIMED_MIN_TOKENS = 5;
const TIMED_SIMILARITY = 0.5;

/**
 * Indices of `items` forming similar-content groups (single-link at
 * `threshold`, ≥ `minTokens` tokens each) that span ≥3 distinct accounts.
 */
function similarSubgroups(
  items: ExtractedData[],
  minTokens = TIMED_MIN_TOKENS,
  threshold = TIMED_SIMILARITY,
): number[][] {
  const texts = items.map((d) => d.content ?? '');
  const long = texts.map((t) => tokenize(t).length >= minTokens);
  const parent = items.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  forEachSimilarPair(
    texts.map((t, i) => (long[i] ? wordSetOf(t) : NO_WORDS)),
    threshold,
    (a, b) => find(a) === find(b),
    (a, b) => {
      parent[find(a)] = find(b);
    },
  );
  const comps = new Map<number, number[]>();
  items.forEach((_, i) => {
    if (!long[i]) return;
    const r = find(i);
    comps.set(r, [...(comps.get(r) ?? []), i]);
  });
  return [...comps.values()].filter(
    (idx) => idx.length >= 2 && new Set(idx.map((i) => normalizeUsername(items[i]!.username))).size >= 3,
  );
}

/**
 * An account is "bursting" only with CONTENT evidence:
 *  - ≥3 comments inside 5 minutes (precise timestamps) of which at least two
 *    are similar (≥ TIMED_SIMILARITY), or
 *  - ≥2 of its own comments are near-duplicates of each other (templating).
 * Fast replying alone (an argument, an OP answering questions) is never a
 * signal. Page subjects / OPs are never flagged.
 */
function detectBurstActivity(
  dataBatch: ExtractedData[],
  opUsers: Set<string>,
): string[] {
  const byUser = new Map<string, ExtractedData[]>();
  for (const data of dataBatch) {
    const user = normalizeUsername(data.username ?? '');
    if (!user || opUsers.has(user)) continue;
    const list = byUser.get(user) ?? [];
    list.push(data);
    byUser.set(user, list);
  }

  const burstUsers: string[] = [];
  for (const [user, comments] of byUser) {
    if (comments.length < BURST_MIN_COMMENTS) continue;
    if (hasTimeBurst(comments) || hasSelfDuplicates(comments)) {
      burstUsers.push(user);
    }
  }
  return burstUsers;
}

/**
 * Similarity checks one account's comments may cost. Pairs are visited
 * nearest-first, so every pair of an account with up to ~60 comments is
 * still checked; a page where one account posts hundreds of distinct
 * comments can no longer stall the tab.
 */
export const MAX_PAIR_CHECKS_PER_AUTHOR = 2_000;

/**
 * True when some pair (a, b) passes `similar`, visiting pairs by distance
 * (b − a = 1, 2, …) up to `reach[a]`, within the shared comparison budget.
 */
function anyNearPair(n: number, reach: (a: number) => number, similar: (a: number, b: number) => boolean): boolean {
  let budget = MAX_PAIR_CHECKS_PER_AUTHOR;
  for (let gap = 1; gap < n; gap++) {
    let visited = false;
    for (let a = 0; a + gap < n; a++) {
      if (a + gap > reach(a)) continue;
      visited = true;
      if (budget-- <= 0) return false;
      if (similar(a, a + gap)) return true;
    }
    if (!visited) return false;
  }
  return false;
}

function hasTimeBurst(comments: ExtractedData[]): boolean {
  const timed = preciselyTimed(comments, BURST_WINDOW_MS);
  const n = timed.length;
  if (n < BURST_MIN_COMMENTS) return false;
  // A 5-minute window starting at comment i covers i..end(i); it counts when
  // it holds ≥ BURST_MIN_COMMENTS. Pair (a, b) shares such a window iff some
  // counting window starting at or before a reaches b: reach[a] ≥ b.
  const reach: number[] = [];
  let end = 0;
  let best = -1;
  for (let i = 0; i < n; i++) {
    end = Math.max(end, i);
    while (end + 1 < n && timed[end + 1]!.t - timed[i]!.t <= BURST_WINDOW_MS) end++;
    if (end - i + 1 >= BURST_MIN_COMMENTS) best = Math.max(best, end);
    reach.push(best);
  }
  const texts = timed.map((x) => x.item.content ?? '');
  const long = texts.map((t) => tokenize(t).length >= TIMED_MIN_TOKENS);
  return anyNearPair(
    n,
    (a) => reach[a]!,
    (a, b) => long[a]! && long[b]! && calculateSimilarity(texts[a]!, texts[b]!) >= TIMED_SIMILARITY,
  );
}

/**
 * Split vouching handoff inside one real reply chain. Three distinct accounts
 * must independently cover all three semantic roles:
 *   1. explicit financial profit / payout result bait,
 *   2. mentor/expert recommendation or vouch, and
 *   3. an off-platform app plus a concrete handle, phone or messaging link.
 *
 * Only accounts that contribute one of those roles are returned. Questions,
 * reactions and warnings in the same thread are never implicated.
 */
function detectVouchChains(dataBatch: ExtractedData[]): string[] {
  const groups = new Map<string, ExtractedData[]>();
  for (const d of dataBatch) {
    if (!d.threadId) continue;
    groups.set(d.threadId, [...(groups.get(d.threadId) ?? []), d]);
  }

  const members = new Set<string>();
  for (const items of groups.values()) {
    const profit = new Set<string>();
    const vouch = new Set<string>();
    const contact = new Set<string>();
    for (const d of items) {
      const user = normalizeUsername(d.username);
      if (!user || !d.content) continue;
      const scam = analyzeScam(d.content);
      if (scam.warning) continue;
      if (scam.profitBait) profit.add(user);
      if (scam.mentorVouch) vouch.add(user);
      if (scam.targetedHandoff || hasMessagingDestination(d)) contact.add(user);
    }

    // A cue-rich comment cannot manufacture a ring by itself. Require a
    // distinct account assignment for each role (small sets, bounded window).
    const hasIndependentRoles = [...profit].some((p) =>
      [...vouch].some((v) => v !== p && [...contact].some((c) => c !== p && c !== v)),
    );
    if (hasIndependentRoles) {
      for (const user of [...profit, ...vouch, ...contact]) members.add(user);
    }
  }
  return [...members];
}

/** Concrete off-platform destination supplied through an actual anchor. */
function hasMessagingDestination(data: ExtractedData): boolean {
  return (data.links ?? []).some((link) =>
    /^https?:\/\/(?:[^/]+\.)?(?:t\.me|telegram\.me|wa\.me|chat\.whatsapp\.com|signal\.me)\//i.test(link.href),
  );
}

/** Accounts needed to call a repeated advisor or handle a ring (page-wide). */
const RING_MIN_ACCOUNTS = 2;

/**
 * Repeated-advisor testimonial rings: 2+ distinct accounts anywhere on the
 * page praising the same honorific-named advisor ("Mrs Evelyn Hart") or
 * promoting the same contact handle. Every member must praise (vouch,
 * "helped me", profit / payout claim) and not warn; at least one member's
 * comment must be a testimonial, contact handoff or payout shill. Two fans
 * saying "Mr Beast changed my life" never qualify: neither is a scam comment.
 */
function detectAdvisorRings(dataBatch: ExtractedData[]): string[] {
  const usersByTarget = new Map<string, Set<string>>();
  const evidenced = new Set<string>();
  for (const d of dataBatch) {
    const user = normalizeUsername(d.username);
    if (!user || !d.content) continue;
    const scam = analyzeScam(d.content);
    if (scam.warning || scam.ringTargets.length === 0) continue;
    const scamComment = scam.testimonial || scam.contactHandoff || scam.payoutShill;
    if (!scam.praise && !scamComment) continue;
    for (const target of scam.ringTargets) {
      const users = usersByTarget.get(target) ?? new Set<string>();
      users.add(user);
      usersByTarget.set(target, users);
      if (scamComment) evidenced.add(target);
    }
  }
  const members = new Set<string>();
  for (const [target, users] of usersByTarget) {
    if (evidenced.has(target) && users.size >= RING_MIN_ACCOUNTS) users.forEach((u) => members.add(u));
  }
  return [...members];
}

/**
 * Mainstream destinations people link organically. Exempt from BOTH co-URL
 * and co-domain: on real threads (UCI YouTube set) several genuine viewers
 * paste the same video link, one Wikipedia article cited by three people is a
 * citation, four people sharing their own Substack posts on an X timeline or
 * four Amazon picks in a "best kettle" thread are not a campaign. Copypasta
 * pushing one of these links is still caught by the duplicate / swarm text
 * signals.
 *
 * Deliberately NOT exempt: URL shorteners (bit.ly, amzn.to…: the target is
 * hidden), messaging invites (t.me, wa.me, discord.gg, chat.whatsapp.com),
 * link-in-bio hubs (linktr.ee) and every unknown or promo domain.
 */
export const COMMON_LINK_DESTINATIONS: ReadonlySet<string> = new Set([
  // Platforms
  'youtube.com', 'youtu.be', 'x.com', 'twitter.com', 'reddit.com', 'redd.it', 'imgur.com',
  'steamcommunity.com', 'steampowered.com', 'tiktok.com', 'twitch.tv', 't.co', 'vimeo.com',
  'instagram.com', 'facebook.com', 'linkedin.com', 'threads.net', 'bsky.app', 'pinterest.com', 'tumblr.com',
  // Writing, music and podcasts
  'substack.com', 'medium.com', 'spotify.com', 'soundcloud.com', 'bandcamp.com', 'apple.com',
  // Shopping
  'amazon.com', 'amazon.co.uk', 'amazon.de', 'amazon.fr', 'amazon.it', 'amazon.es', 'amazon.ca',
  'amazon.com.au', 'amazon.co.jp', 'amazon.in', 'amazon.com.mx', 'amazon.com.br',
  // Reference and code
  'wikipedia.org', 'github.com', 'gitlab.com', 'stackoverflow.com', 'stackexchange.com', 'arxiv.org',
  'archive.org', 'archive.ph', 'google.com',
  // Major news outlets (the same list the spoofed-news check protects)
  ...PROTECTED_NEWS_DOMAINS,
]);

/** Thresholds: same URL from 3+ accounts; same site from 4+ accounts. */
const CO_URL_MIN_ACCOUNTS = 3;
const CO_DOMAIN_MIN_ACCOUNTS = 4;

interface LinkSwarms {
  coUrl: Set<string>;
  coDomain: Set<string>;
}

/**
 * Co-URL and co-domain swarms over the page batch. An account counted in a
 * co-URL swarm is never also counted in a co-domain push for that same site.
 */
function detectLinkSwarms(dataBatch: ExtractedData[]): LinkSwarms {
  const pageUrl = dataBatch.find((d) => d.url)?.url;
  const ownHost = registrableDomain(pageHost(pageUrl));
  const ownUrl = extractUrls(pageUrl)[0]?.normalized;
  const usersByUrl = new Map<string, Set<string>>();
  const byDomain = new Map<string, { users: Set<string>; urls: Set<string> }>();

  for (const d of dataBatch) {
    const user = normalizeUsername(d.username ?? '');
    if (!user) continue;
    for (const link of extractUrls(d.content)) {
      const site = registrableDomain(link.cleanHost);
      if (!site) continue;
      // The page's own site is never a "domain push"; linking back to the
      // page itself is never a "link swarm"; common destinations are neither.
      if (site === ownHost || COMMON_LINK_DESTINATIONS.has(site) || link.normalized === ownUrl) continue;

      const users = usersByUrl.get(link.normalized) ?? new Set<string>();
      users.add(user);
      usersByUrl.set(link.normalized, users);
      const entry = byDomain.get(site) ?? { users: new Set<string>(), urls: new Set<string>() };
      entry.users.add(user);
      entry.urls.add(link.normalized);
      byDomain.set(site, entry);
    }
  }

  const coUrl = new Set<string>();
  /** site → accounts already counted through a co-URL swarm on it. */
  const coUrlBySite = new Map<string, Set<string>>();
  for (const [url, users] of usersByUrl) {
    if (users.size < CO_URL_MIN_ACCOUNTS) continue;
    const site = registrableDomain(url.split('/')[0]!);
    const counted = coUrlBySite.get(site) ?? new Set<string>();
    for (const u of users) {
      coUrl.add(u);
      counted.add(u);
    }
    coUrlBySite.set(site, counted);
  }

  const coDomain = new Set<string>();
  for (const [site, { users, urls }] of byDomain) {
    if (users.size < CO_DOMAIN_MIN_ACCOUNTS || urls.size < 2) continue;
    const already = coUrlBySite.get(site);
    for (const u of users) if (!already?.has(u)) coDomain.add(u);
  }
  return { coUrl, coDomain };
}

function hasSelfDuplicates(comments: ExtractedData[]): boolean {
  const texts = comments.map((c) => c.content?.trim() ?? '');
  return anyNearPair(
    texts.length,
    () => texts.length,
    (a, b) => texts[a]!.length >= 12 && texts[b]!.length >= 12 && calculateSimilarity(texts[a]!, texts[b]!) >= 0.7,
  );
}

/** Accounts sharing a name pattern up to digits ("sam1", "sam22", "sam333"), 3+ per pattern. */
function detectUsernamePatterns(dataBatch: ExtractedData[]): string[] {
  const groups = new Map<string, Set<string>>();
  for (const d of dataBatch) {
    // Platform-assigned handles (TikTok user123…) all share one pattern.
    if (isPlatformDefaultHandle(d.username, d.platform)) continue;
    const name = normalizeUsername(d.username);
    const pattern = name.replace(/\d+/g, '#');
    if (!name || !pattern.includes('#')) continue;
    groups.set(pattern, (groups.get(pattern) ?? new Set<string>()).add(name));
  }
  return [...groups.values()].filter((names) => names.size >= 3).flatMap((names) => [...names]);
}

export interface ParsedTimestamp {
  /** Epoch ms (for relative labels: estimated). */
  t: number;
  /** Uncertainty of `t` — the size of the bucket the label describes. */
  precisionMs: number;
}

const UNIT_MS: Record<string, number> = {
  second: 1_000,
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 604_800_000,
  month: 2_592_000_000,
  year: 31_536_000_000,
};

const ISO_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?(?:Z|[+-]\d{2}:?\d{2})?$/;

/**
 * Parse a timestamp and report how precise it is.
 * Only ISO-8601 is accepted for absolute times: `Date.parse` guesses at
 * free text (e.g. "Nov 3" → year 2001), which is worse than no timestamp.
 */
export function parseTimestamp(raw?: string): ParsedTimestamp | null {
  const s = raw?.trim();
  if (!s) return null;

  const iso = s.match(ISO_RE);
  if (iso) {
    const ms = Date.parse(s);
    if (Number.isNaN(ms)) return null;
    const precisionMs = iso[6] !== undefined
      ? UNIT_MS.second!
      : iso[4] !== undefined
        ? UNIT_MS.minute!
        : UNIT_MS.day!;
    return { t: ms, precisionMs };
  }

  // Relative: "2 minutes ago", "1 hour ago"
  const rel = s
    .toLowerCase()
    .match(/(\d+)\s*(second|minute|hour|day|week|month|year)s?\s*ago/);
  if (rel) {
    const unitMs = UNIT_MS[rel[2]!]!;
    return { t: Date.now() - Number(rel[1]) * unitMs, precisionMs: unitMs };
  }

  return null;
}

function maxConfidence(a: Confidence, b: Confidence): Confidence {
  const order = { low: 0, medium: 1, high: 2 };
  return order[a] >= order[b] ? a : b;
}
