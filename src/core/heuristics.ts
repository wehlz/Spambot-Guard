/**
 * Per-comment heuristics: username shape, content shape and scam patterns.
 * Each check adds suspicion points and a human-readable flag.
 */
import type { ExtractedData } from '../types';
import { scanSlice } from './limits';
import { disguisedLink, linkHosts } from './links';
import { memo } from './memo';
import { detectSpoofedNewsDomain } from './news-domains';
import { isPlatformDefaultHandle } from './normalize';
import { analyzeScam, containsPhrase, detectHomoglyphDomain, detectLookalikeDomain, normalizeText } from './scam';
import { decodePunycodeHost } from './urls';

export interface HeuristicResult {
  /** 0–100, higher = more suspicious */
  score: number;
  flags: string[];
}

/**
 * Suspicion points per heuristic (trust = 100 - capped sum). Single source of
 * truth: the README scoring table and analytics exports read these, and
 * tests/readme.test.ts fails if the README drifts from them.
 */
export const HEURISTIC_POINTS = {
  usernameEndsWithDigits: 20,
  randomHexUsername: 15,
  genericUsername: 20,
  veryShortComment: 5,
  excessiveEmojis: 10,
  allCaps: 10,
  repeatedWords: 15,
  excessiveLinks: 15,
  repetitiveCharacters: 10,
  llmBoilerplate: 15,
  spamPhrase: 20,
  /** "check my b.i.o", "🍑 in bio", "look at my pfp" */
  linkInBioLure: 25,
  /** t.me / wa.me links, "@handle on Telegram", +CC phone numbers, "message her on WhatsApp" */
  contactHandoff: 40,
  /** profit claim (money or crypto) + advisor / "helped me" / vouch / credential ("Mrs X, a licensed broker, helped me grow 1.5 BTC to 6 BTC") */
  investmentTestimonial: 35,
  /** typo-squatted or mixed-script brand domain (steamcomrnunity.com, stеamcommunity.com): red on its own */
  lookalikeDomain: 65,
  /** news / reference outlet spoof: wаshingtonpost.com (Cyrillic а), xn-- hosts, reuter5.com, washingtonpost.pm */
  spoofedNewsDomain: 50,
  /** "your account has been reported" + "add me" / contact */
  fakeSupport: 45,
  /** recover stolen/lost crypto or accounts + DM / @handle / contact */
  recoveryScam: 45,
  /** "wallet out of sync" + validate/link, or claim/connect-wallet URL on a high-abuse TLD */
  walletDrainer: 50,
  /** "you've been selected as a winner" + contact / messaging app */
  giveawayHandoff: 45,
  /** "got my second payout" + a named person or vouch */
  payoutShill: 40,
  /** "where Twitter can't see", or a profile pointer + suggestive cue */
  adultLure: 45,
  /** handle contains the page author's name + giveaway/prize/… (or support/team/… + a lure cue); see ./impersonation */
  creatorImpersonation: 45,
  /** handle contains the page author's name, no role word, but the comment has a scam signal */
  creatorLookalikeWithScam: 25,
  /** link text names one site, the link opens another (paypal.com → evil host) */
  disguisedLink: 45,
  /** a lure/spam/contact pattern only visible after normalization = filter evasion */
  obfuscatedSpam: 40,
  accountUnder7Days: 30,
  accountUnder30Days: 15,
  followRatioOver10: 15,
  followRatioOver3: 8,
} as const;

/**
 * Signals specific enough to hide a red comment for: each names a
 * concrete scam mechanism, never a shape heuristic like digits or emoji.
 */
export const SCAM_FAMILY_FLAGS = [
  'Lookalike domain',
  'Contact handoff',
  'Wallet drainer or airdrop phishing',
  'Fake support account threat',
  'Disguised link',
] as const;

/** Every per-comment heuristic. Points add up, capped at 100. */
export function analyzeHeuristics(data: ExtractedData): HeuristicResult {
  const flags: string[] = [];
  let score = 0;
  const fire = (points: number, flag: string) => {
    score += points;
    flags.push(flag);
  };
  const P = HEURISTIC_POINTS;
  const { username, content, metadata } = data;

  // Platform-assigned handles (TikTok user123…, YouTube @user-…, Reddit
  // Word_Word_1234) are what most real people never change: zero weight.
  if (username && !isPlatformDefaultHandle(username, data.platform)) {
    // One username-shape flag for "user1234": generic, not also "ends with digits".
    if (/^(user|guest|account|player)\d+$/i.test(username.replace(/^@/, ''))) fire(P.genericUsername, 'Generic username pattern');
    // A 4-digit year (mike1987, sarah2004) is how real people pick handles.
    else if (/\d{4,}$/.test(username) && !YEAR_SUFFIX.test(username)) {
      fire(P.usernameEndsWithDigits, 'Username ends with digits (common bot pattern)');
    }
    // The hex run must contain a digit: "my_facade" and "the_decade" are words.
    if (RANDOM_HEX_USERNAME.test(username)) fire(P.randomHexUsername, 'Randomized username pattern');
  }

  if (content) {
    if (content.length < 10) fire(P.veryShortComment, 'Very short comment');
    if (content.length < 100 && countEmojis(content) > 3) fire(P.excessiveEmojis, 'Excessive emojis');
    if (content.length > 20 && content === content.toUpperCase() && /[A-Z]/.test(content)) {
      fire(P.allCaps, 'All caps content (spam indicator)');
    }
    if (hasRepeatedWordSpam(content)) fire(P.repeatedWords, 'Repeated words (spam template)');
    const links = content.match(/https?:\/\/[^\s]+/gi)?.length ?? 0;
    if (links >= 3) fire(P.excessiveLinks, `Excessive links (${links})`);
    if (/(.)\1{4,}/.test(content)) fire(P.repetitiveCharacters, 'Repetitive characters');
    const norm = normalizeText(scanSlice(content));
    if (LLM_BOILERPLATE_PHRASES.some((phrase) => containsPhrase(norm, phrase))) fire(P.llmBoilerplate, 'LLM boilerplate text');

    // Scam patterns, matched after NFKC / homoglyph / spaced-letter normalization.
    const scam = analyzeScam(content);
    if (scam.spamPhrase) fire(P.spamPhrase, `Spam phrase: "${scam.spamPhrase}"`);
    if (scam.lure) fire(P.linkInBioLure, 'Link-in-bio lure');
    if (scam.contactHandoff) fire(P.contactHandoff, 'Contact handoff (off-platform messaging)');
    if (scam.testimonial) fire(P.investmentTestimonial, 'Investment testimonial pattern');
    // A spoofed news host the generic lookalike check also found counts once.
    const newsSpoof = detectSpoofedNewsDomain(content);
    if (newsSpoof) fire(P.spoofedNewsDomain, `Lookalike / spoofed news domain (${newsSpoof})`);
    if (scam.lookalikeDomain && scam.lookalikeDomain !== newsSpoof) fire(P.lookalikeDomain, `Lookalike domain (${scam.lookalikeDomain})`);
    if (scam.evasion) fire(P.obfuscatedSpam, 'Obfuscated spam text');
    if (scam.fakeSupport) fire(P.fakeSupport, 'Fake support account threat');
    if (scam.recovery) fire(P.recoveryScam, 'Recovery scam');
    if (scam.walletDrainer) fire(P.walletDrainer, 'Wallet drainer or airdrop phishing');
    if (scam.giveaway) fire(P.giveawayHandoff, 'Fake giveaway handoff');
    if (scam.payoutShill) fire(P.payoutShill, 'Payout shill');
    if (scam.adultLure) fire(P.adultLure, 'Adult profile lure');
  }

  // Link targets, read from the anchors: what the visible text doesn't show.
  const disguise = disguisedLink(data.links);
  if (disguise) fire(P.disguisedLink, `Disguised link (shows ${disguise.shown}, opens ${disguise.opens})`);
  if (!flags.some((f) => f.startsWith('Lookalike domain'))) {
    // Anchor destinations are explicit URL contexts. Check their real hrefs
    // separately so the bare-prose TLD guard cannot hide an IDN phishing link.
    const destinations = (data.links ?? []).map((link) => link.href).join(' ');
    const hosts = linkHosts(data.links);
    const decodedHosts = hosts.map(decodePunycodeHost).join(' ');
    const hidden =
      detectHomoglyphDomain(destinations) ??
      detectHomoglyphDomain(decodedHosts) ??
      detectLookalikeDomain(hosts.join(' '));
    if (hidden) fire(P.lookalikeDomain, `Lookalike domain (${hidden})`);
  }

  // Account-level signals need metadata that only eval datasets carry today:
  // logged-out page scraping never sees account age or follower counts.
  // Validate their weights with `npm run eval` before an adapter feeds them.
  if (metadata?.accountAge !== undefined) {
    if (metadata.accountAge < 7) fire(P.accountUnder7Days, 'Account less than 7 days old');
    else if (metadata.accountAge < 30) fire(P.accountUnder30Days, 'Account less than 30 days old');
  }
  if (metadata?.followerCount !== undefined && metadata.followingCount !== undefined) {
    const ratio = metadata.followingCount / (metadata.followerCount || 1);
    if (ratio > 10) fire(P.followRatioOver10, 'Very high following/follower ratio (> 10:1)');
    else if (ratio > 3) fire(P.followRatioOver3, 'High following/follower ratio (> 3:1)');
  }

  return { score: Math.min(score, 100), flags };
}

/** Exactly four trailing digits that read as a birth / graduation year, 1930–2029. */
export const YEAR_SUFFIX = /(?<!\d)(?:19[3-9]\d|20[0-2]\d)$/;

/** letters + "_" + a 6+ char hex run that includes at least one digit. */
const RANDOM_HEX_USERNAME = /[a-z]+_(?=[a-f0-9]*\d)[a-f0-9]{6,}(?![a-z0-9])/i;

/**
 * Self-disclosure boilerplate that LLM output leaks verbatim into spam.
 *
 * Generic "AI-sounding" English ("on the other hand", "in conclusion",
 * "it is important to note") was removed: it is ordinary human prose and
 * fired on real people with no evidence of precision. Re-add phrases only
 * when `npm run eval` on real labeled data shows they earn their weight.
 * "generated by ai" was removed too — humans write it when *accusing* a post.
 */
const LLM_BOILERPLATE_PHRASES = [
  'as an ai language model',
  'as a large language model',
  'i am an ai language model',
  "i'm an ai language model",
  'regenerate response',
];

/**
 * Function words that recur naturally in any prose. Counting them made
 * every comment over ~30 words look like a "spam template" ("the" ×4).
 */
const STOPWORDS = new Set(
  (
    'a an the and or but nor so yet if then than that this these those ' +
    'is am are was were be been being do does did have has had having ' +
    'i me my mine we us our you your he him his she her it its they them their ' +
    'to of in on at by for with from into onto about as up down out over under ' +
    'not no just also very too can could would should will shall may might must ' +
    'what which who whom whose when where why how all any some each every ' +
    'there here more most other such only own same again once really like'
  ).split(' '),
);

/** Minimum repeats of one content word, and its minimum share of content words. */
const REPEAT_MIN_COUNT = 4;
const REPEAT_MIN_SHARE = 0.3;
const REPEAT_MIN_CONTENT_WORDS = 5;

/**
 * True when a single content word dominates the text ("buy buy buy buy now"),
 * not merely when it recurs inside a longer comment.
 */
export function hasRepeatedWordSpam(text: string): boolean {
  const words = text
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}']/gu, ''))
    .filter((w) => w.length > 0 && !STOPWORDS.has(w));
  if (words.length < REPEAT_MIN_CONTENT_WORDS) return false;

  const freq = new Map<string, number>();
  let top = 0;
  for (const w of words) {
    const n = (freq.get(w) ?? 0) + 1;
    freq.set(w, n);
    if (n > top) top = n;
  }
  return top >= REPEAT_MIN_COUNT && top / words.length >= REPEAT_MIN_SHARE;
}

const PICTOGRAPHIC = /\p{Extended_Pictographic}/u;

let graphemeSegmenter: Intl.Segmenter | null | undefined;

/**
 * Count emoji as user-perceived characters (grapheme clusters).
 * 👨‍👩‍👧 (family, joined with ZWJ) and 👍🏽 (skin tone) are ONE emoji each;
 * counting code points made them 3 and 2. Falls back to code points where
 * Intl.Segmenter is unavailable. \p{Extended_Pictographic} (not \p{Emoji})
 * keeps digits and "#" from counting.
 */
export const countEmojis = memo(computeEmojiCount);

function computeEmojiCount(text: string): number {
  if (graphemeSegmenter === undefined) {
    graphemeSegmenter =
      typeof Intl !== 'undefined' && 'Segmenter' in Intl
        ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
        : null;
  }
  if (graphemeSegmenter) {
    let n = 0;
    for (const { segment } of graphemeSegmenter.segment(text)) {
      if (PICTOGRAPHIC.test(segment)) n += 1;
    }
    return n;
  }
  return text.match(/\p{Extended_Pictographic}/gu)?.length ?? 0;
}
