/**
 * Page-level scoring pipeline shared by the content script and the eval
 * harness, so `npm run eval` measures exactly what users see.
 *
 *   batch ──► scoreComments ──► per-user map ──► coordinatePage ──► badges
 */
import type { CheckSummary, DetectionResult, ExtractedData } from '../types';
import {
  applyCoordinatedFlags,
  coordinationSteps,
  enrichWithCoordination,
  finish,
  type CoordinatedResult,
} from './coordinator';
import { runDetection } from './engine';
import { applyImpersonation, creatorFrom, detectImpersonation } from './impersonation';
import { normalizeUsername } from './normalize';
import { buildReason, independentTrustOf, isYellowFloorFlag, scoreHeuristics } from './scorer';

/** Per-comment results by author + text; rescans only score what is new. */
const resultCache = new Map<string, DetectionResult>();
const RESULT_CACHE_SIZE = 5_000;
/** The scanner reuses a comment's data object while the comment is unchanged. */
const byObject = new WeakMap<ExtractedData, DetectionResult>();

/** One comment's own result (cached); scoreComments keeps each author's worst. */
export function detectComment(data: ExtractedData): DetectionResult {
  const known = byObject.get(data);
  if (known) return known;
  const key = [data.platform, data.username, data.content, data.profileLink, JSON.stringify(data.metadata ?? ''), JSON.stringify(data.links ?? '')].join('\u0001');
  let result = resultCache.get(key);
  if (!result) {
    result = runDetection(data);
    if (resultCache.size >= RESULT_CACHE_SIZE) resultCache.delete(resultCache.keys().next().value!);
    resultCache.set(key, result);
  }
  if (result.data !== data) result = { ...result, data };
  byObject.set(data, result);
  return result;
}

const LEADING_HANDLE = /^\s*@([\p{L}\p{N}_.-]{1,64})(?=\s|[,:;!?]|$)/u;

/** A leading @mention is conversation only when that account is actually in this thread. */
function addressesThreadParticipant(data: ExtractedData, participants: Set<string>): boolean {
  const match = data.content?.match(LEADING_HANDLE);
  return !!match && participants.has(normalizeUsername(match[1]));
}

/**
 * Additional account candidates made from a top-level author's own reply
 * sequence. Scam pitches are often split across a root and several
 * self-replies; ordinary replies addressed to another participant are not
 * part of that monologue.
 */
function selfReplyMonologues(comments: ExtractedData[]): ExtractedData[] {
  const threads = new Map<string, ExtractedData[]>();
  for (const data of comments) {
    if (!data.threadId) continue;
    const thread = threads.get(data.threadId);
    if (thread) thread.push(data);
    else threads.set(data.threadId, [data]);
  }

  const out: ExtractedData[] = [];
  for (const thread of threads.values()) {
    const top = thread.find((data) => !data.parentId);
    const author = normalizeUsername(top?.username);
    if (!top || !author) continue;
    const participants = new Set(thread.map((data) => normalizeUsername(data.username)).filter(Boolean));
    const replies = thread.filter(
      (data) => !!data.parentId && normalizeUsername(data.username) === author && !addressesThreadParticipant(data, participants),
    );
    if (replies.length < 2) continue;
    const parts = [top, ...replies];
    out.push({
      ...top,
      content: parts.map((data) => data.content?.trim()).filter(Boolean).join('\n'),
      links: parts.flatMap((data) => data.links ?? []),
    });
  }
  return out;
}

/**
 * Add another comment's yellow-floor flags to an account's chosen result, so
 * the floor applies once per account on top of its independent evidence.
 */
function withYellowFloor(result: DetectionResult, source: DetectionResult): DetectionResult {
  const added = source.flags.filter((flag) => isYellowFloorFlag(flag) && !result.flags.includes(flag));
  if (added.length === 0 || result.flags.some(isYellowFloorFlag)) return result;
  const flags = [...result.flags, ...added];
  const scored = scoreHeuristics({ score: 100 - independentTrustOf(result), flags });
  const links = Math.max(result.checkSummary?.links ?? 0, source.checkSummary?.links ?? 0);
  return {
    ...result,
    trustScore: scored.trustScore,
    suspicionLevel: scored.suspicionLevel,
    recommendation: scored.recommendation,
    flags,
    reason: buildReason(flags, scored.trustScore),
    ...(result.checkSummary
      ? { checkSummary: { ...result.checkSummary, contentSignals: result.checkSummary.contentSignals + added.length, links } }
      : {}),
    details: { ...result.details, heuristicScore: scored.trustScore, independentTrust: scored.independentTrust },
  };
}

/**
 * Score EVERY comment and keep, per account, its most suspicious one (lowest
 * trust; ties keep the earlier comment). A bot can't hide spam behind a
 * harmless first comment: the account's badge and tooltip reflect the worst
 * thing it posted on the page. `primary` (page subject) overrides its user's
 * entry. "Most suspicious" is judged without yellow-floor flags, which are
 * then applied to that pick, so they can never change which evidence decides
 * red.
 */
export function scoreComments(
  comments: ExtractedData[],
  primary?: DetectionResult | null,
): Map<string, DetectionResult> {
  const map = new Map<string, DetectionResult>();
  const floors = new Map<string, DetectionResult>();
  const creator = creatorFrom(primary);
  const scoreCandidate = (data: ExtractedData) => {
    const key = normalizeUsername(data.username);
    if (!key) return;
    let result = detectComment(data);
    if (result.skipped) return;
    // Accounts named like the page author, in the author's own thread.
    if (creator) result = applyImpersonation(result, detectImpersonation(creator, data.username, data.content));
    const current = map.get(key);
    if (!current || independentTrustOf(result) < independentTrustOf(current)) map.set(key, result);
    if (!floors.has(key) && result.flags.some(isYellowFloorFlag)) floors.set(key, result);
  };
  for (const data of comments) scoreCandidate(data);
  for (const monologue of selfReplyMonologues(comments)) scoreCandidate(monologue);
  for (const [key, source] of floors) map.set(key, withYellowFloor(map.get(key)!, source));
  const primaryKey = normalizeUsername(primary?.data?.username);
  if (primary && !primary.skipped && primaryKey) map.set(primaryKey, primary);
  return map;
}

/** Swarm checks need at least this many distinct accounts. */
const MIN_COORDINATION_AUTHORS = 3;

/**
 * Whether the page is one conversation, so page-wide coordination checks
 * mean something. X's Home, Search, List and profile timelines are feeds of
 * unrelated posts from strangers: four people sharing their own newsletters
 * there is not a campaign. Only a post page (`/handle/status/123`) and its
 * replies is a thread. Every other platform's pages are scanned as threads.
 */
export function coordinationApplies(platform: string, url: string): boolean {
  if (platform !== 'twitter') return true;
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return false;
  }
  return /^\/\w{1,15}\/status\/\d+/.test(path);
}

/**
 * Record page-level check status on every result (and the page subject) for
 * the tooltip's "Checks evaluated" lines: how many distinct authors were on
 * the page and whether coordination ran. Explainability only: scores,
 * flags and levels are untouched. Call after coordinatePage().
 */
export function annotatePageChecks(
  map: Map<string, DetectionResult>,
  options: { coordinationEnabled: boolean; timeline?: boolean },
  primary?: DetectionResult | null,
): DetectionResult | null {
  const pageAuthors = map.size;
  const coordination: CheckSummary['coordination'] = !options.coordinationEnabled
    ? 'off'
    : options.timeline
      ? 'timeline'
      : pageAuthors < MIN_COORDINATION_AUTHORS
      ? 'too-few-authors'
      : 'checked';
  const annotate = (r: DetectionResult): DetectionResult =>
    r.checkSummary ? { ...r, checkSummary: { ...r.checkSummary, pageAuthors, coordination } } : r;
  for (const [key, result] of map) map.set(key, annotate(result));
  return primary ? annotate(primary) : null;
}

export interface CoordinationOutcome {
  coordinated: CoordinatedResult;
  /** Primary result with coordination applied (fresh copy; never stacked). */
  displayPrimary: DetectionResult | null;
}

/**
 * Coordinated-behavior detection over the raw batch (duplicates kept), one
 * window per step, then each user's own evidence is applied to `map` in
 * place. The page subject is exempt from burst detection.
 */
export function* coordinatePageSteps(
  map: Map<string, DetectionResult>,
  batch: ExtractedData[],
  primary?: DetectionResult | null,
): Generator<void, CoordinationOutcome> {
  const coordinated = yield* coordinationSteps(batch, { opUsernames: [primary?.data?.username] });
  return applyCoordination(map, coordinated, primary);
}

/** Apply a coordination result to a freshly scored map (also reused while the batch is unchanged). */
export function applyCoordination(
  map: Map<string, DetectionResult>,
  coordinated: CoordinatedResult,
  primary?: DetectionResult | null,
): CoordinationOutcome {
  if (coordinated.flags.length === 0) return { coordinated, displayPrimary: primary ?? null };
  applyCoordinatedFlags(map, coordinated);
  const displayPrimary = primary ? enrichWithCoordination({ ...primary, flags: [...primary.flags] }, coordinated) : null;
  return { coordinated, displayPrimary };
}

export function coordinatePage(
  map: Map<string, DetectionResult>,
  batch: ExtractedData[],
  _platform?: string,
  primary?: DetectionResult | null,
): CoordinationOutcome {
  return finish(coordinatePageSteps(map, batch, primary));
}
