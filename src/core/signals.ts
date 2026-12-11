/**
 * Catalog of every scoring signal: what it is, where it applies and how many
 * points it costs. Built from the live constants, so it cannot disagree with
 * the scoring code. Used by the README drift test and the analytics export.
 */
import {
  FRAMING_BONUS,
  MAX_COORDINATION_PENALTY,
  MULTI_SIGNAL_BONUS,
  SIGNAL_CONFIDENCE,
  SIGNAL_FLAGS,
  SIGNAL_PENALTY,
  type Confidence,
  type SignalKind,
} from './coordinator';
import { HEURISTIC_POINTS } from './heuristics';

export type SignalCategory = 'username' | 'content' | 'account-metadata' | 'coordination';

export interface SignalSpec {
  /** Normalized flag name (what analytics/eval aggregate on). */
  flag: string;
  category: SignalCategory;
  /** Suspicion points (heuristics) or trust penalty (coordination). */
  points: number;
  /** Coordination only: confidence level of the signal. */
  confidence?: Confidence;
  /** Plain-language trigger condition. */
  trigger: string;
}

const P = HEURISTIC_POINTS;

export const HEURISTIC_SIGNALS: SignalSpec[] = [
  { flag: 'Username ends with digits', category: 'username', points: P.usernameEndsWithDigits, trigger: 'username ends in 4+ digits (not a 1930–2029 year, not a platform-default handle, not already generic)' },
  { flag: 'Randomized username pattern', category: 'username', points: P.randomHexUsername, trigger: 'letters + "_" + 6+ hex chars containing a digit (user_4f9a3b)' },
  { flag: 'Generic username pattern', category: 'username', points: P.genericUsername, trigger: 'user/guest/account/player followed only by digits (not a platform-default handle)' },
  { flag: 'Very short comment', category: 'content', points: P.veryShortComment, trigger: 'fewer than 10 characters' },
  { flag: 'Excessive emojis', category: 'content', points: P.excessiveEmojis, trigger: '4+ emoji (grapheme clusters) in under 100 characters' },
  { flag: 'All caps content', category: 'content', points: P.allCaps, trigger: 'over 20 characters, all upper-case' },
  { flag: 'Repeated words', category: 'content', points: P.repeatedWords, trigger: 'one non-stopword is 4+ occurrences and 30%+ of content words' },
  { flag: 'Excessive links', category: 'content', points: P.excessiveLinks, trigger: '3+ http(s) links' },
  { flag: 'Repetitive characters', category: 'content', points: P.repetitiveCharacters, trigger: 'same character 5+ times in a row' },
  { flag: 'LLM boilerplate text', category: 'content', points: P.llmBoilerplate, trigger: 'verbatim "as an AI language model"-style self-disclosure' },
  { flag: 'Spam phrase', category: 'content', points: P.spamPhrase, trigger: 'whole-word "click here", "free money", "dm me", "limited time offer" (after normalization)' },
  { flag: 'Link-in-bio lure', category: 'content', points: P.linkInBioLure, trigger: '"check my bio/pfp", "link in bio", "🍑 in bio", incl. spaced-out "c.h.e.c.k m.y b.i.o"; "check out my page/profile/link/channel" only with a suggestive or money cue' },
  { flag: 'Contact handoff', category: 'content', points: P.contactHandoff, trigger: 't.me / wa.me / signal.me links, @handle next to Telegram/WhatsApp/…, "message her on WhatsApp", +CC phone numbers' },
  { flag: 'Investment testimonial pattern', category: 'content', points: P.investmentTestimonial, trigger: 'profit claim in money or crypto (BTC/ETH/USDT/SOL/USD/EUR/GBP, $ € £) + advisor name / "helped me" / vouch / credential ("licensed broker"), or a vouched-for or credentialed advisor in a finance context' },
  { flag: 'Lookalike domain', category: 'content', points: P.lookalikeDomain, trigger: 'typo-squatted brand domain (steamcomrnunity.com, dlscord.gift, paypa1…) or a mixed-script host (Cyrillic "е" in stеamcommunity.com)' },
  { flag: 'Lookalike / spoofed news domain', category: 'content', points: P.spoofedNewsDomain, trigger: 'a news / reference outlet domain faked with Cyrillic or Greek letters, Punycode (xn--), digit tricks (reuter5.com) or the exact name on a throwaway TLD (washingtonpost.pm); real outlets, their subdomains and country editions never fire' },
  { flag: 'Fake support account threat', category: 'content', points: P.fakeSupport, trigger: '"your account has been reported/suspended", "pending ban" or "I accidentally reported your account" plus "add me" / "contact me" / a contact handoff / a fake admin or support contact / a labelled Discord handle' },
  { flag: 'Recovery scam', category: 'content', points: P.recoveryScam, trigger: 'recovering stolen/lost/hacked funds, crypto or accounts plus DM / contact cue / non-leading @handle' },
  { flag: 'Wallet drainer or airdrop phishing', category: 'content', points: P.walletDrainer, trigger: '"wallet out of sync / compromised" plus validate-rectify action or link, or a claim/airdrop/connect-wallet URL on a high-abuse TLD' },
  { flag: 'Fake giveaway handoff', category: 'content', points: P.giveawayHandoff, trigger: '"you\'ve been selected as a winner" / "claim your prize" plus a messaging app or contact cue' },
  { flag: 'Payout shill', category: 'content', points: P.payoutShill, trigger: '"got my second payout" plus a named person, advisor or vouch ("she is amazing")' },
  { flag: 'Finance/crypto destination pitch', category: 'content', points: P.financeDestination, trigger: 'a real off-platform destination (text URL or link target; platform, .gov/.edu and news sites excluded) plus a finance/crypto cue and either an account/support action or 2+ distinct registrable sites; warnings, negations and reference framing veto it; applied last as a yellow floor (trust ≤ 40), never red' },
  { flag: 'Creator impersonation', category: 'username', points: P.creatorImpersonation, trigger: 'handle contains the page author\'s name (not their own account; names of 5+ chars) plus giveaway/winner/prize/reward/promo/telegram/whatsapp/airdrop/crypto, or support/official/team/help/admin plus an action or lure cue' },
  { flag: 'Creator lookalike with scam signal', category: 'username', points: P.creatorLookalikeWithScam, trigger: 'handle contains the page author\'s name and the comment already has a scam signal' },
  { flag: 'Adult profile lure', category: 'content', points: P.adultLure, trigger: '"where Twitter can\'t see", or a profile pointer / bio lure plus a suggestive cue' },
  { flag: 'Disguised link', category: 'content', points: P.disguisedLink, trigger: 'a link whose text is a bare URL for one site while it opens another (redirect wrappers unwrapped locally; shorteners and archive mirrors skipped)' },
  { flag: 'Obfuscated spam text', category: 'content', points: P.obfuscatedSpam, trigger: 'a lure / spam phrase / contact handoff visible only after undoing stylized letters, homoglyphs or spacing' },
  { flag: 'Account less than 7 days old', category: 'account-metadata', points: P.accountUnder7Days, trigger: 'metadata.accountAge < 7 (not populated by current scrapers)' },
  { flag: 'Account less than 30 days old', category: 'account-metadata', points: P.accountUnder30Days, trigger: 'metadata.accountAge < 30 (not populated by current scrapers)' },
  { flag: 'Very high following/follower ratio', category: 'account-metadata', points: P.followRatioOver10, trigger: 'following / followers > 10 (not populated by current scrapers)' },
  { flag: 'High following/follower ratio', category: 'account-metadata', points: P.followRatioOver3, trigger: 'following / followers > 3 (not populated by current scrapers)' },
];

const COORDINATION_TRIGGERS: Record<SignalKind, string> = {
  duplicate: 'near-identical text (Jaccard ≥ 0.7, 8+ tokens) shared by 3+ accounts',
  swarm: 'similar comments (5+ words) from 3+ accounts inside a 60 s burst, or 5 adjacent long comments with 2+ similar pairs; timing alone never counts',
  burst: 'one account: 3+ comments within 5 min with 2+ of them similar, or 2+ self-duplicates (page author exempt); timing alone never counts',
  usernameCluster: '3+ usernames identical except for digits (sam1, sam2, sam3); platform-default handles (TikTok user123…) are skipped',
  vouchChain: 'one reply chain where three distinct accounts independently supply profit/result bait, a mentor/expert vouch, and an off-platform app plus a concrete handle/phone/link; only cue-contributing accounts count',
  advisorRing: '2+ accounts page-wide praising the same honorific-named advisor (Mrs/Mr/Dr + name) or promoting the same contact handle, with a testimonial / handoff / payout comment among them; warnings never count. The one signal that is yellow on its own',
  coUrl: 'the exact same link (tracking parameters stripped) from 3+ accounts; mainstream platforms, reference sites (Wikipedia, GitHub, Archive) and the page itself are exempt',
  coDomain: '4+ accounts linking different pages of the same site; mainstream platforms, reference sites and the page’s own site are exempt; never stacked with co-URL for the same site',
  framing: 'shock framing (BREAKING, SHARE BEFORE THEY DELETE, 🚨🚨, 40%+ capitals) on an account that ALREADY has another coordination signal; added on top of the cap, never alone',
};

export const COORDINATION_SIGNALS: SignalSpec[] = (
  Object.keys(SIGNAL_FLAGS) as SignalKind[]
).map((kind) => ({
  // Same normalization as eval/metrics (a trailing "(…)" is detail, not the flag).
  flag: SIGNAL_FLAGS[kind].replace(/\s*\([^)]*\)\s*$/, ''),
  category: 'coordination' as const,
  points: SIGNAL_PENALTY[kind],
  confidence: SIGNAL_CONFIDENCE[kind],
  trigger: COORDINATION_TRIGGERS[kind],
}));

export const SIGNAL_CATALOG: SignalSpec[] = [...HEURISTIC_SIGNALS, ...COORDINATION_SIGNALS];

export const COORDINATION_RULES = {
  multiSignalBonus: MULTI_SIGNAL_BONUS,
  maxPenalty: MAX_COORDINATION_PENALTY,
  framingBonus: FRAMING_BONUS,
} as const;
