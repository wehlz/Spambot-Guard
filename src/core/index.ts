/**
 * Pure detection core — no DOM, no browser/extension APIs.
 *
 * Importable from plain Node (eval harness, tests, future npm package).
 * Enforced by `npm run compile:core` (lib ES2022, no DOM types) and
 * tests/core-boundary.test.ts.
 */
export {
  analyzeHeuristics,
  countEmojis,
  FINANCE_DESTINATION_FLAG,
  hasRepeatedWordSpam,
  type HeuristicResult,
} from './heuristics';
export {
  buildReason,
  getTrustLabel,
  HIGH_SUSPICION_LABEL,
  scoreHeuristics,
  SIGNAL_DISCLAIMER,
  suspicionLevelFromTrust,
  type ScoredResult,
  type SuspicionLevel,
  type TrustLabel,
} from './scorer';
export {
  applyCoordinatedFlags,
  calculateSimilarity,
  detectCoordinatedBehavior,
  enrichWithCoordination,
  parseTimestamp,
  SIGNAL_FLAGS,
  tokenize,
  type Confidence,
  type CoordinatedResult,
  type CoordinationOptions,
  type ParsedTimestamp,
  type SignalKind,
  type UserEvidence,
} from './coordinator';
export { runDetection } from './engine';
export { getContextLabels, SOURCE_CONTEXT_NOTE } from './context-labels';
export { SOURCE_CONTEXT, type SourceEntry, type SourceKind } from './data/source-context';
export { hasManipulativeFraming } from './framing';
export { detectSpoofedNewsDomain, PROTECTED_NEWS_DOMAINS } from './news-domains';
export {
  decodePunycodeHost,
  decodePunycodeLabel,
  destinationHost,
  extractUrls,
  isDelegatedTld,
  REDIRECT_WRAPPERS,
  registrableDomain,
  type ExtractedUrl,
} from './urls';
export {
  applyImpersonation,
  creatorFrom,
  detectImpersonation,
  handleFromProfileLink,
  IMPERSONATION_FLAG,
  LOOKALIKE_SCAM_FLAG,
  type Creator,
  type ImpersonationLevel,
} from './impersonation';
export { normalizeUsername } from './normalize';
export {
  annotatePageChecks,
  applyCoordination,
  coordinatePage,
  coordinationApplies,
  coordinatePageSteps,
  detectComment,
  scoreComments,
  type CoordinationOutcome,
} from './page';
export {
  buildSnapshot,
  hostOf,
  isPageSnapshot,
  pageKindOf,
  snapshotLink,
  SNAPSHOT_SCHEMA,
  SNAPSHOT_SCHEMA_VERSION,
  type PageKind,
  type PageSnapshot,
  type SnapshotComment,
  type SnapshotInput,
} from './snapshot';
export type { CheckSummary, ContextLabel, DetectionResult, ExtractedData, PageLink } from '../types';
export { HEURISTIC_POINTS, SCAM_FAMILY_FLAGS } from './heuristics';
export {
  COORDINATION_RULES,
  COORDINATION_SIGNALS,
  HEURISTIC_SIGNALS,
  SIGNAL_CATALOG,
  type SignalCategory,
  type SignalSpec,
} from './signals';
export { compareVersions, validateRemoteConfig, type ConfigValidation } from './config';
export {
  analyzeScam,
  containsPhrase,
  deobfuscate,
  detectContactHandoff,
  detectHomoglyphDomain,
  detectLookalikeDomain,
  detectTestimonial,
  normalizeText,
  type ScamAnalysis,
} from './scam';
