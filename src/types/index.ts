/**
 * One comment-scanning rule for inline badges: where comments live and how
 * to extract the author, content, and timestamp from each.
 */
export interface InlineScanRule {
  root: string;
  username: string;
  /** Attribute on the root element holding the author (e.g. shreddit's `author`). */
  usernameAttr?: string;
  /**
   * Take the username from the matched link's href path (`/handle`) instead
   * of its text. X renders the display name as the first profile link; the
   * href carries the real @handle that username heuristics need.
   */
  usernameFromHref?: boolean;
  content: string;
  timestamp?: string;
  /**
   * Author header inside a root. From the second one on, the root holds a
   * quoted post by someone else (X quote tweets), which is not read.
   */
  authorHeader?: string;
}

/**
 * Remote selector hotfixes, fetched from the repo's `config` branch. Rules
 * are a fallback, used only when the built-in rules find no comments, so a
 * push can patch a broken selector without a store release but can never
 * disable a working one. An empty config changes nothing.
 */
export interface RemoteConfig {
  /** Config revision, bumped on every change (not the extension version). */
  version: string;
  /** Oldest extension version that understands this config. */
  minExtensionVersion?: string;
  inlineScanRules?: Record<string, InlineScanRule[]>;
  /** Username selectors outside comment roots (video owner etc.). */
  usernameFallbacks?: Record<string, string[]>;
}

/** A link inside a comment: what it says, and where it really goes. */
export interface PageLink {
  text: string;
  /** Destination with redirect wrappers (youtube.com/redirect, Steam linkfilter…) removed. */
  href: string;
}

export interface ExtractedData {
  username: string | null;
  content: string | null;
  /** Links in the comment, read from the anchors (not from the visible text). */
  links?: PageLink[];
  platform: string;
  url: string;
  timestamp?: string;
  profileLink?: string;
  /** Page-local comment id (stable for the page session; no platform ids). */
  commentId?: string;
  /** commentId of the comment this one replies to, when the DOM nests replies. */
  parentId?: string;
  /** commentId of the top-level comment of this reply thread. */
  threadId?: string;
  metadata?: {
    accountAge?: number; // in days
    followerCount?: number;
    followingCount?: number;
    postCount?: number;
    /** YouTube video id when extracted from a watch page */
    videoId?: string;
    /** Steam (and similar) page classification */
    pageType?: string;
  };
}

/** A factual, neutral label about a source. Not a risk signal. */
export interface ContextLabel {
  kind: 'state-media' | 'satire';
  /** Short pill text: "State media" / "Satire". */
  label: string;
  /** The matched account handle or domain ("@rt_com", "rt.com"). */
  source: string;
  /** Whether the AUTHOR is the outlet, or the comment LINKS to it. */
  via: 'account' | 'link';
  /** One-line plain description for the tooltip. */
  detail: string;
}

/** Deterministic record of the checks run on one item (explainability only). */
export interface CheckSummary {
  /** Per-comment signals (scam, handoff, handle, impersonation…) that fired. */
  contentSignals: number;
  /** Links / domains found in the text. */
  links: number;
  /** Of those, spoofed / lookalike domains. */
  spoofedLinks: number;
  /** Emphatic / shock phrasing seen (scored only alongside coordination). */
  emphaticFraming: boolean;
  /** Distinct authors on the page (set by the page pipeline). */
  pageAuthors?: number;
  /** Page-level coordination status (set by the page pipeline). `timeline`: a feed, not a thread (X Home / Search). */
  coordination?: 'checked' | 'too-few-authors' | 'off' | 'timeline';
}

export interface DetectionResult {
  /** Analysis failed: render nothing rather than a made-up score. */
  skipped?: true;
  trustScore: number; // 0-100 (100 = most trustworthy)
  suspicionLevel: 'low' | 'medium' | 'high';
  recommendation: string;
  flags: string[];
  /** Extracted input that was analyzed */
  data: ExtractedData;
  reason: string;
  /** True when coordinated-behavior flags were applied */
  coordinated?: boolean;
  /**
   * Neutral source context (state media / satire). Informational only:
   * NEVER changes trustScore, suspicionLevel or flags.
   */
  contextLabels?: ContextLabel[];
  /**
   * What was checked, for the tooltip's "Checks evaluated" lines. In memory
   * only (never stored or exported); never affects the score.
   */
  checkSummary?: CheckSummary;
  details: {
    heuristicScore: number;
    /** Raw suspicion before inversion (0–100, higher = worse) */
    suspicionScore?: number;
    behaviorScore?: number;
    /** Trust without yellow-floor flags (finance destination); present only when one fired. */
    independentTrust?: number;
  };
}

// Type guard for platform detection
export type Platform =
  | 'youtube'
  | 'reddit'
  | 'twitter'
  | 'tiktok'
  | 'steam';

export type SupportedPlatform = Platform | 'unknown';

/** Extension settings persisted in storage. */
export interface ExtensionSettings {
  enabled: boolean;
  showBadges: boolean;
  /** Badges on flagged accounts only (yellow/red), or a ✓ on everyone else too. */
  badgeDensity: 'flagged' | 'all';
  /** Platforms the user switched off ("youtube", "reddit"…). */
  disabledSites: string[];
  /** Fold away comments with a high-confidence scam signal behind "Show anyway". */
  collapseScams: boolean;
  /** Detect reply swarms / duplicate content across the page */
  coordinatedDetection: boolean;
  /** Show neutral source-context pills (state media / satire). Never affects scores. */
  showSourceContext: boolean;
  /** Popup and on-page theme: 'auto' follows the OS (popup) or the host site (on page). */
  appearance: 'auto' | 'light' | 'dark';
}

/** Default extension settings applied on first install. */
export const DEFAULT_SETTINGS: ExtensionSettings = {
  enabled: true,
  showBadges: true,
  badgeDensity: 'flagged',
  disabledSites: [],
  // TODO(v1.2.0 release gate): ship this default only after the frozen
  // Milestone A holdout confirms zero red human false positives.
  collapseScams: true,
  coordinatedDetection: true,
  showSourceContext: true,
  appearance: 'auto',
};

/** Per-page detection counts, grouped by suspicion level. */
export interface PageStats {
  safe: number;
  caution: number;
  bot: number;
}
