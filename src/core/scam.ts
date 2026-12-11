/**
 * Modern scam-pattern detection: text normalization against evasion,
 * contact handoffs, investment testimonials, link-in-bio lures and
 * lookalike (typo-squatted) domains. Pure functions, no DOM.
 *
 * Design rule: every detector needs a SPECIFIC cue. Words like "Telegram",
 * a dollar amount or a phone-shaped number never fire on their own, so
 * ordinary finance/tech discussion stays green.
 */

// Normalization

import { scanSlice } from './limits';
import { memo } from './memo';
import {
  decodePunycodeHost,
  extractUrls,
  isDelegatedTld,
  registrableDomain,
  splitDomain,
} from './urls';

const ZERO_WIDTH = /[​-‍⁠﻿­]/g;
/** Quote-like characters used to evade contractions, but only between letters. */
const INNER_LETTER_QUOTE = /(?<=\p{L})[`´ʹʻʼ‘’‛′＇](?=\p{L})/gu;

/** Cyrillic/Greek/IPA letters that render like Latin ones. */
const HOMOGLYPHS: Record<string, string> = {
  а: 'a', в: 'b', е: 'e', ё: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't',
  у: 'y', х: 'x', і: 'i', ї: 'i', ј: 'j', ѕ: 's', ԁ: 'd', ӏ: 'l', ԛ: 'q', ԝ: 'w', ѵ: 'v',
  α: 'a', β: 'b', ε: 'e', η: 'n', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u',
  χ: 'x', ɑ: 'a', ɡ: 'g', ɩ: 'i', ʀ: 'r', ᴄ: 'c', ᴅ: 'd', ᴇ: 'e', ɪ: 'i', ᴋ: 'k', ᴍ: 'm',
  ɴ: 'n', ᴏ: 'o', ᴘ: 'p', ᴛ: 't', ᴜ: 'u', ᴠ: 'v', ᴡ: 'w', ʏ: 'y', ᴢ: 'z',
};
const HOMOGLYPH_CLASS = Object.keys(HOMOGLYPHS).join('');
const HOMOGLYPH_RE = new RegExp(`[${HOMOGLYPH_CLASS}]`, 'g');
const HAS_HOMOGLYPH = new RegExp(`[${HOMOGLYPH_CLASS}]`);
/** A Cyrillic/Greek letter with no Latin twin (д, я, λ, ω…): the text is really written in that script. */
const GENUINE_CYRILLIC_GREEK = new RegExp(`(?![${HOMOGLYPH_CLASS}])[\\p{Script=Cyrillic}\\p{Script=Greek}]`, 'u');
const WORD_TOKEN = /[\p{L}\p{M}\p{N}]+/gu;

/**
 * Map lookalike letters to Latin only where they disguise Latin text:
 *  - inside a token that mixes scripts ("сheck", "bіо", "t.mе"), or
 *  - in an all-lookalike token ("с.һ.е.с.k" spaced out) when the text has no
 *    genuine Cyrillic/Greek letters at all.
 * Real Russian or Greek ("Привет", "Πολύ καλό") is left as written.
 */
function foldDisguisedLatin(lower: string): string {
  if (!HAS_HOMOGLYPH.test(lower)) return lower;
  const foreignText = GENUINE_CYRILLIC_GREEK.test(lower);
  return lower.replace(WORD_TOKEN, (token) => {
    if (!HAS_HOMOGLYPH.test(token)) return token;
    if (!/[a-z]/.test(token) && foreignText) return token;
    return token.replace(HOMOGLYPH_RE, (ch) => HOMOGLYPHS[ch] ?? ch);
  });
}

/**
 * NFKC (folds 𝐛𝐨𝐥𝐝 / 𝓈𝒸𝓇𝒾𝓅𝓉 / ｆｕｌｌｗｉｄｔｈ letters to ASCII), strip
 * zero-width characters, lowercase, map disguised homoglyphs, collapse whitespace.
 */
export function normalizeText(text: string): string {
  return foldDisguisedLatin(
    text.normalize('NFKC').replace(ZERO_WIDTH, '').replace(INNER_LETTER_QUOTE, "'").toLowerCase(),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

/** Runs of ≥3 single letters/digits separated by spacing punctuation: "c.h.e.c.k". */
const SPACED_RUN = /(?<![a-z0-9])(?:[a-z0-9][\s.\-_*·•|/]+){2,}[a-z0-9](?![a-z0-9])/g;

export interface Deobfuscated {
  /** Text with spaced-out runs joined and "[.]" / " dot " folded to ".". */
  text: string;
  /** The joined spaced-out runs, e.g. "checkmybio" from "c.h.e.c.k m.y b.i.o". */
  runs: string[];
}

/** Undo common filter-evasion spacing on already-normalized text. */
export function deobfuscate(normalized: string): Deobfuscated {
  const runs: string[] = [];
  const text = normalized
    // A sentence-ending period after a complete hostname is punctuation:
    // "help.steampowered.com. never trust…" must not become the fake host
    // "help.steampowered.com.never" in the join below. Anchored at the start
    // of a host token: starting inside "a.a.a.a…" made this quadratic.
    .replace(/(?<![a-z0-9.-])((?:[a-z0-9-]+\.)+[a-z]{2,24})\.(?=\s)/g, '$1')
    .replace(/\s*(?:\[\.\]|\(\.\)|\{\.\}|\[dot\]|\(dot\)|\s+dot\s+)\s*/g, '.')
    // "anna underscore invest" → "anna_invest"
    .replace(/([a-z0-9])\s*(?:\(underscore\)|\[underscore\]|\s+underscore\s+)\s*(?=[a-z0-9])/g, '$1_')
    .replace(SPACED_RUN, (run) => {
      const joined = run.replace(/[^a-z0-9]/g, '');
      runs.push(joined);
      return joined;
    })
    // "t . me / handle" → "t.me/handle"
    .replace(/(\w)\s*\.\s*(?=\w)/g, '$1.')
    .replace(/(\w\.\w+)\s*\/\s*(?=\w)/g, '$1/');
  return { text, runs };
}

// Contact handoff

const MESSAGING_APP =
  '(?:telegrams?|telegarm|telegrm|tele gram|whatsapps?|whats apps?|whatsaps?|watsapps?|whatapps?|signal app|wechat|viber|kik|snapchat)';

const LINK_HANDOFF =
  /\b(?:t|telegram)\.me\/(\+?[a-z0-9_]{3,})|\bwa\.me\/(\+?\d{6,})|\bchat\.whatsapp\.com\/([a-z0-9]{6,})|\bsignal\.me\/#?([a-z0-9_.]{3,})/g;

/** "@handle on telegram" / "telegram: @handle" (within 3 words), not a leading reply mention. */
const APP_THEN_HANDLE = new RegExp(`\\b${MESSAGING_APP}\\b\\W+(?:[a-z]+\\W+){0,3}?@([a-z0-9_]{4,32})`, 'g');
const HANDLE_THEN_APP = new RegExp(`(?<!^)@([a-z0-9_]{4,32})\\W+(?:[a-z]+\\W+){0,3}?${MESSAGING_APP}\\b`, 'g');

/** "message her on whatsapp", "reach out to him via telegram" */
const CUE_THEN_APP = new RegExp(
  `\\b(?:reach|contact|message|msg|text|write|dm|inbox|chat with|talk to|add)\\s+(?:out to\\s+)?(?:her|him|them|me|us)?\\s*(?:directly\\s+)?(?:on|via|through|at|in)\\s+${MESSAGING_APP}\\b`,
);

/**
 * Explicit international format: "+CC" then space/dash-separated groups
 * (10–15 digits total, checked below). Dots are not separators, so "+20.5"
 * or "+3.2 2024" can never read as a phone number.
 */
const INTL_PHONE = /(?:^|[^\w+])\+(\d{1,3}[\s-]?\(?\d{1,4}\)?(?:[\s-]?\d{2,4}){1,4})(?![\d.])/g;
/** Bare 10-digit number only right after a messaging/contact cue. */
const CUED_PHONE = new RegExp(
  `\\b(?:${MESSAGING_APP}|call|text|contact)\\W+(?:[a-z]+\\W+){0,3}?(\\(?\\d{3}\\)?[\\s.-]?\\d{3}[\\s.-]?\\d{4})\\b`,
  'g',
);

/** Messaging app used as a verb: "telegram me", "whatsapp her". ("signal me" is plain English.) */
const APP_AS_VERB = /\b(?:telegram|whatsapp|whats app|wechat|viber)\s+(?:me|us|her|him|them)\b/;

/**
 * "she is on WhatsApp", "he's available on Telegram" — only a handoff in a
 * money context (a profit claim or finance vocabulary), checked by the caller.
 */
const APP_PRESENCE = new RegExp(
  `\\b(?:(?:she|he|they)(?:'s| is| are)|shes|hes)\\s+(?:(?:also|mostly|only)\\s+)?(?:on|available on|active on|reachable on|reachable via)\\s+${MESSAGING_APP}\\b`,
);

/**
 * "tg" (Telegram) only after a contact verb ("dm me on tg") or as a labelled
 * handle ("tg: @anna", "tg: anna_invest"). On its own "tg" is also "thank god".
 */
const CUE_THEN_TG =
  /\b(?:reach|contact|message|msg|text|write|dm|inbox|chat with|talk to|add)\s+(?:out to\s+)?(?:her|him|them|me|us)?\s*(?:directly\s+)?(?:on|via|through|at|in)\s+tg\b/;
const TG_LABELLED_HANDLE = /\btg\s*[:-]\s*(@[a-z0-9_]{4,32}|[a-z0-9]*[_\d][a-z0-9_]{3,31})\b/g;

/**
 * Social apps are where real people share their own profile ("my ig is
 * @…", "add me on discord"), so they need more than one cue: a third-person
 * pointer or "search her name" AND a money / vouch context.
 */
const SOCIAL_APP = '(?:instagram|insta|ig|facebook|fb|discord)';
const THIRD_PARTY_SOCIAL = new RegExp(
  `\\b(?:reach out to|contact|message|msg|text|write to|dm|inbox|chat with|talk to)\\s+(?:her|him)\\s+(?:directly\\s+)?(?:on|via|through|at|in)\\s+${SOCIAL_APP}\\b`,
);
const SOCIAL_HANDLE = new RegExp(`\\b${SOCIAL_APP}\\b\\W+(?:[a-z]+\\W+){0,3}?@([a-z0-9_.]{4,32})`, 'g');
const SEARCH_NAME = /\b(?:search|look up|google|find)\s+(?:her|his|their)\s+(?:full\s+)?name\s+(?:on|in)\s+[a-z]/;
/** Money context for the social-app rules ("he trades skins" is not one; "I trade with her" is). */
const SOCIAL_MONEY =
  /\b(?:invest\w*|crypto|bitcoin|btc|usdt|forex|profits?|income|payouts?|broker|account manager|signals|trad(?:e|ed|ing) with)\b/;

/**
 * Other languages: a third-person contact verb + a messaging app, and (third
 * cue) an earnings claim, because these lists are thinner than the English
 * ones. Unicode-aware boundaries: `\b` does not see Cyrillic letters.
 */
const INTL_APP = '(?:telegram|whatsapp|whats app|signal|wechat|viber)';
const RU_APP = '(?:телеграм\\p{L}*|телег[аеу]|тг|ватсап\\p{L}*|вотсап\\p{L}*|вацап\\p{L}*|вайбер\\p{L}*|telegram|whatsapp|viber)';
const INTL_HANDOFF = [
  // Spanish: "escríbele por WhatsApp", "contáctala en Telegram"
  new RegExp(`(?<![\\p{L}])(?:escr[ií]bele|cont[aá]ctal[ao]|h[aá]blale|m[aá]ndale (?:un )?mensaje|b[uú]scal[ao])\\s+(?:por|en|al|v[ií]a)\\s+${INTL_APP}`, 'u'),
  // Portuguese: "chama ela no WhatsApp", "fale com ele pelo Telegram"
  new RegExp(`(?<![\\p{L}])(?:chama (?:ela|ele)|chame (?:ela|ele)|fala com (?:ela|ele)|fale com (?:ela|ele)|contate-[ao]|contata (?:ela|ele)|procure (?:ela|ele))\\s+(?:no|na|pelo|pela|via|em)\\s+${INTL_APP}`, 'u'),
  // Russian: "пишите ей в телеграм", "свяжитесь с ним в ватсапе"
  new RegExp(`(?<![\\p{L}])(?:пиши(?:те)?|напиши(?:те)?|обращайтесь|свяжитесь|звоните)\\s+(?:ей|ему|к\\s+ней|к\\s+нему|с\\s+ней|с\\s+ним)\\s+(?:в|на|через)\\s+${RU_APP}`, 'u'),
  // Turkish: "telegramdan yazın", "whatsapp'tan ulaşın"
  new RegExp(`(?<![\\p{L}])${INTL_APP}(?:'?(?:dan|den|tan|ten))?\\s+(?:ona\\s+|kendisine\\s+)?(?:yaz[ıi]n|ula[şs][ıi]n|mesaj at[ıi]n)(?![\\p{L}])`, 'u'),
  // Indonesian: "hubungi beliau di WhatsApp"
  new RegExp(`(?<![\\p{L}])(?:hubungi|kontak|chat)\\s+(?:beliau|dia|ibu \\p{L}+|bu \\p{L}+|bapak \\p{L}+|pak \\p{L}+)\\s+(?:di|via|lewat|melalui)\\s+${INTL_APP}`, 'u'),
  // Hindi (Latin script): "unko whatsapp pe message karo"
  new RegExp(`(?<![\\p{L}])(?:unko|unhe|unse|usko|inko|madam ko|sir ko)\\s+(?:\\p{L}+\\s+){0,2}?${INTL_APP}\\s+(?:pe|par|pr)\\s+(?:message|msg|contact|sampark)\\s+(?:karo|karein|kare|kijiye|karen|kro)(?![\\p{L}])`, 'u'),
];
/** Earnings claim in the same languages (verb, or an amount with a currency). */
const INTL_EARNINGS = new RegExp(
  '(?<![\\p{L}])(?:gan[ée]|ganhei|lucrei|lucr[ée]|kazand[ıi]m|untung|kamaye|kamaya|заработ\\p{L}*|инвест\\p{L}*|invert[ií]\\p{L}*|investi\\p{L}*|yat[ıi]r[ıi]m\\p{L}*|kripto|крипт\\p{L}*)(?![\\p{L}])' +
    '|\\d[\\d.,]*\\s?(?:k|mil|bin|juta|ribu|тыс\\p{L}*\\.?)?\\s?(?:\\$|€|₺|₹|usd|d[óo]lares|reais|euros?|lira|rupees|rupiah|руб\\p{L}*)' +
    '|(?:r\\$|\\$|€|₹|rp)\\s?\\d',
  'u',
);
const ANY_HANDLE = /(?<![\w@])@([a-z0-9_]{4,32})\b/g;

const digitsOnly = (s: string) => s.replace(/\D/g, '');

export interface ContactHandoff {
  found: boolean;
  /** Normalized contact targets (handles, links, phone digits) for chain detection. */
  targets: string[];
}

export function detectContactHandoff(deob: string): ContactHandoff {
  const targets = new Set<string>();
  let found = false;
  for (const m of deob.matchAll(LINK_HANDOFF)) {
    found = true;
    targets.add(`contact:${(m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').replace(/^\+/, '')}`);
  }
  for (const re of [APP_THEN_HANDLE, HANDLE_THEN_APP]) {
    for (const m of deob.matchAll(re)) {
      found = true;
      targets.add(`contact:${m[1]}`);
    }
  }
  if (CUE_THEN_APP.test(deob) || APP_AS_VERB.test(deob) || CUE_THEN_TG.test(deob)) found = true;
  for (const m of deob.matchAll(TG_LABELLED_HANDLE)) {
    found = true;
    targets.add(`contact:${m[1]!.replace(/^@/, '')}`);
  }
  if (APP_PRESENCE.test(deob) && (FINANCE.test(deob) || PROFIT_CLAIM.some((re) => re.test(deob)))) {
    found = true;
  }
  // Social apps: pointer (third person / handle / "search her name") + money or vouch.
  const socialHandles = [...deob.matchAll(SOCIAL_HANDLE)].map((m) => m[1]!.replace(/\.+$/, ''));
  const socialPointer = THIRD_PARTY_SOCIAL.test(deob) || SEARCH_NAME.test(deob);
  // Money, not praise: "she helped me with my portfolio, contact her on
  // instagram for commissions" is an artist referral.
  const money = SOCIAL_MONEY.test(deob) || PROFIT_CLAIM.some((re) => re.test(deob));
  if (money && (socialPointer || (socialHandles.length > 0 && FINANCE.test(deob)))) {
    found = true;
    for (const h of socialHandles) targets.add(`contact:${h}`);
  }
  // Other languages: contact verb + app + earnings claim.
  if (INTL_HANDOFF.some((re) => re.test(deob)) && INTL_EARNINGS.test(deob)) {
    found = true;
    for (const m of deob.matchAll(ANY_HANDLE)) targets.add(`contact:${m[1]}`);
  }
  for (const m of deob.matchAll(INTL_PHONE)) {
    const d = digitsOnly(m[1]!);
    if (d.length >= 10 && d.length <= 15) {
      found = true;
      targets.add(`phone:${d}`);
    }
  }
  for (const m of deob.matchAll(CUED_PHONE)) {
    found = true;
    targets.add(`phone:${digitsOnly(m[1]!)}`);
  }
  return { found, targets: [...targets] };
}

// Investment / vouching testimonial

const FINANCE =
  /\b(?:invest(?:ed|ing|ment|ments|or)?|trad(?:e|ed|es|ing|er)|crypto|bitcoin|btc|eth|usdt|forex|portfolio|profits?|returns?|earn(?:ed|ings|ing)?|income|payouts?|withdraw(?:al|n|als)?|financial|broker|account manager)\b/;

/** An amount of money or crypto: "$3k", "€500", "1.5 btc", "2,000 usdt", "300 dollars". */
const AMOUNT =
  '(?:[$€£]\\s?\\d[\\d,.]*\\s?k?\\b|(?<![\\w,.])\\d[\\d,.]*\\s?k?\\s?(?:btc|eth|usdt|sol|usd|eur|gbp|bitcoin|dollars|euros|pounds|grand)\\b)';

/** "$3k … reach(ed) … $41k", "grow 1.5 BTC to 6 BTC", "made $12,000", "withdrew 2 eth" */
const PROFIT_CLAIM = [
  new RegExp(`${AMOUNT}[^\\n]{0,80}?\\b(?:to|into|now|reach|reached|turned|grew|became|over|got)\\b[^\\n]{0,40}?${AMOUNT}`),
  new RegExp(`\\b(?:made|earned|profit(?:ed)?|returns? of|withdrew|cashed out|received)\\s+(?:over\\s+|about\\s+|around\\s+|up to\\s+)?${AMOUNT}`),
  /\b\d{2,}\s?(?:%|percent|x)\s+(?:profit|returns?|roi|gains?)\b/,
];

/** "a licensed broker", "certified trader", "registered financial advisor": the scam's credential line. */
const CREDENTIAL =
  /\b(?:licensed|certified|registered|regulated|professional|expert)\s+(?:crypto\s+|forex\s+|financial\s+|investment\s+)?(?:broker|trader|advisor|adviser|account manager|investment manager|analyst|portfolio manager)\b/;

const STOP = new Set(['and', 'the', 'is', 'was', 'a', 'an', 'of', 'to', 'in', 'on', 'for', 'with', 'my', 'me', 'you', 'it']);
const ADVISOR =
  /\b(?:mrs|mr|ms|miss|madam|dr|sir|expert|trader|coach|mentor|broker|analyst|advisor|adviser)\.?\s+([a-z][a-z'-]{1,20})(?:\s+([a-z][a-z'-]{1,20}))?/g;

/**
 * A capitalized full name right after a vouching verb, read from the RAW
 * text (case is lost after normalization): "you know Sarah Mitchell too?".
 */
const NAMED_PERSON = /\b(?:know|thanks to|thank you|recommend|bless|trust|contact)\s+([A-Z][a-z]{1,20})\s+([A-Z][a-z]{1,20})\b/g;

/** "got my second payout", "just received another withdrawal". */
const PAYOUT_SHILL =
  /\b(?:got|received|just got|withdrew|cashed out|collected)\s+(?:my|another|a)\s+(?:\w+\s+)?(?:payout|withdrawal|profits?|returns?)\b/;
/** Enthusiastic vouch, only meaningful next to a payout claim. */
const SHILL_VOUCH =
  /\b(?:she|he|they)(?:'s| is| are)\s+(?:so\s+|truly\s+|really\s+)?(?:amazing|the best|a genius|incredible|a blessing|legit|genuine|trustworthy|the real deal)\b/;

const VOUCH = [
  /\b(?:she|he|they|mrs \w+|mr \w+|ms \w+)(?:'s| is| are)\s+(?:legit|genuine|trustworthy|honest|reliable|the real deal)\b/,
  /\b(?:highly\s+)?recommend\s+(?:her|him|them|mrs|mr|ms|dr)\b/,
  /\b(?:god bless (?:her|him)|changed my life|thank you (?:mrs|mr|ms|dr))\b/,
];
const HELPED_ME = /\b(?:helped|guided|mentored|assisted|taught|coached)\s+me\b/;

/** Honorific + name ("Mrs Evelyn Hart", "Dr. Paula"): the shape testimonial rings repeat. */
const HONORIFIC_ADVISOR =
  /\b(?:mrs|mr|ms|miss|madam|dr|sir|sra|sr|dra|ibu|bu|pak)\.?\s+([a-z][a-z'-]{1,20})(?:\s+([a-z][a-z'-]{1,20}))?/g;

/** Someone calling the pattern out: never counted as a ring member. */
const WARNING =
  /\b(?:scam\w*|fake|fraud\w*|bots?|ponzi|report(?:ed|ing)?|beware|not legit|don'?t trust|do not trust|don'?t fall|stay away|impersonat\w*)\b/;

export interface Testimonial {
  found: boolean;
  /** Payout claim vouching for a person (reply-chain shill). */
  payoutShill: boolean;
  /** Praise for a person: vouch, "helped me", a profit claim or a payout claim. */
  praise: boolean;
  /** Named advisors ("advisor:evelyn carter") for chain detection. */
  targets: string[];
  /** Honorific-named advisors only ("advisor:evelyn hart"), for ring detection. */
  ringTargets: string[];
  /** Explicit financial result bait, even when another account supplies the advisor. */
  profitBait: boolean;
  /** Mentor/expert recommendation or vouch, even when finance is split elsewhere. */
  mentorVouch: boolean;
}

export function detectTestimonial(norm: string, raw = ''): Testimonial {
  const targets = new Set<string>();
  for (const m of norm.matchAll(ADVISOR)) {
    const parts = [m[1], m[2]].filter((p): p is string => !!p && !STOP.has(p));
    if (parts.length > 0) targets.add(`advisor:${parts.join(' ')}`);
  }
  const ringTargets = new Set<string>();
  for (const m of norm.matchAll(HONORIFIC_ADVISOR)) {
    // First name only: "Mrs Evelyn Hart" and "Mrs Evelyn" are the same ring.
    if (m[1] && !STOP.has(m[1])) ringTargets.add(`advisor:${m[1]}`);
  }
  const advisor = targets.size > 0;
  // Named people only feed vouch-chain targets; they do not count as an
  // "advisor" for the testimonial rule below.
  const named = [...raw.matchAll(NAMED_PERSON)];
  for (const m of named) targets.add(`advisor:${m[1]!.toLowerCase()} ${m[2]!.toLowerCase()}`);
  const profit = PROFIT_CLAIM.some((re) => re.test(norm));
  const vouch = VOUCH.some((re) => re.test(norm));
  const finance = profit || FINANCE.test(norm);
  const helped = HELPED_ME.test(norm) && finance;

  // A profit claim plus a person behind it, or a named advisor vouched for in
  // a financial context. A bare "$5k profit" or "Mr Beast helped me" is not.
  const credential = CREDENTIAL.test(norm);
  const found = (profit && (advisor || helped || vouch || credential)) || (advisor && (vouch || credential) && finance);
  // Reply-chain shill: a payout claim backed by a person ("you know Sarah
  // Mitchell too? She is amazing, just got my second payout").
  const payoutShill =
    PAYOUT_SHILL.test(norm) && (advisor || named.length > 0 || vouch || SHILL_VOUCH.test(norm));
  const praise = vouch || profit || HELPED_ME.test(norm) || SHILL_VOUCH.test(norm) || PAYOUT_SHILL.test(norm);
  const mentorVouch =
    vouch ||
    (advisor && (credential || HELPED_ME.test(norm) || SHILL_VOUCH.test(norm))) ||
    /\b(?:recommend|vouch for)\s+(?:this\s+)?(?:mentor|expert|coach|broker|trader|advisor|adviser)\b/.test(norm);
  return {
    found,
    payoutShill,
    praise,
    targets: [...targets],
    ringTargets: [...ringTargets],
    profitBait: profit || PAYOUT_SHILL.test(norm),
    mentorVouch,
  };
}

/** True when the text warns about a scam / bots rather than promoting one. */
export const isWarning = (norm: string): boolean => WARNING.test(norm);

// Link-in-bio lures and spam phrases

const LURE_PATTERNS = [
  // "the" only with bio/pfp: "see the link in the description" is how humans talk.
  /\b(?:check|look at|see|visit|peep|tap|click|go to)\s+(?:out\s+)?(?:my\s+(?:bio|pfp|profile pic)|the\s+(?:bio|pfp))\b/,
  /\b(?:link|links|info|details|pics?|content|more|vids?|🍑|🔞)\s+(?:is\s+|are\s+)?in\s+(?:my\s+|the\s+)?(?:bio|pfp|profile)\b/,
  /\b(?:bio|pfp)\s+(?:for|has)\s+(?:more|the link|pics?|content|details)\b/,
  /(?:🍑|🔞|💦|😈)\s*(?:in|on|→|👉)?\s*(?:my\s+)?(?:bio|pfp|profile)\b/,
];
/**
 * "check out my page / profile / link / channel" is how creators promote
 * themselves. It is a lure only next to a suggestive or money cue
 * ("check my profile 🍑", "make 5k a week, check my page").
 */
const SELF_PROMO = /\b(?:check|look at|see|visit|peep|tap|click|go to)\s+(?:out\s+)?my\s+(?:profile|page|link|channel)\b/;
const EARN_OFFER = /\b(?:make|earn|making|earning)\s+[$€£]?\d[\d,.]*\s?k?\b/;
const selfPromoLure = (text: string) =>
  SELF_PROMO.test(text) &&
  (SUGGESTIVE.test(text) || SOCIAL_MONEY.test(text) || EARN_OFFER.test(text) || PROFIT_CLAIM.some((re) => re.test(text)));

/** Joined spaced-out runs that are lures ("c.h.e.c.k m.y b.i.o"). */
const LURE_RUNS = ['checkmybio', 'linkinbio', 'linkinmybio', 'checkmyprofile', 'lookatmyprofile', 'checkmypfp', 'lookatmypfp', 'inmybio'];

export const SPAM_PHRASES = ['click here', 'free money', 'dm me', 'limited time offer'];

const isWord = (ch: string) => ch !== '' && /[\p{L}\p{N}_]/u.test(ch);

/** Whole-phrase match: not glued to letters/digits on either side. */
export function containsPhrase(text: string, phrase: string): boolean {
  let from = 0;
  for (;;) {
    const i = text.indexOf(phrase, from);
    if (i < 0) return false;
    if (!isWord(i > 0 ? text[i - 1]! : '') && !isWord(text[i + phrase.length] ?? '')) return true;
    from = i + 1;
  }
}

const lureIn = (text: string, runs: string[]) =>
  LURE_PATTERNS.some((re) => re.test(text)) || selfPromoLure(text) || runs.some((r) => LURE_RUNS.some((l) => r.includes(l)));

const spamPhraseIn = (text: string, runs: string[]) =>
  SPAM_PHRASES.find(
    (p) => containsPhrase(text, p) || (p.length >= 8 && runs.some((r) => r.includes(p.replace(/ /g, '')))),
  );

// Lookalike (typo-squatted) domains

interface Brand {
  /** Official domains (subdomains included). */
  official: string[];
  /** The brand also runs `<brand>.<ccTLD>` sites: paypal.de, paypal.co.uk. */
  countrySites?: boolean;
}

const BRANDS: Record<string, Brand> = {
  steamcommunity: { official: ['steamcommunity.com'] },
  steampowered: { official: ['steampowered.com'] },
  discord: {
    official: [
      'discord.com', 'discord.gg', 'discordapp.com', 'discordapp.net', 'discord.gift',
      'discord.media', 'discord.new', 'discord.co', 'discord.dev', 'discordstatus.com',
    ],
  },
  paypal: { official: ['paypal.com', 'paypal.me', 'paypal-community.com', 'paypalobjects.com'], countrySites: true },
  metamask: { official: ['metamask.io'] },
  binance: { official: ['binance.com', 'binance.us', 'binance.org'] },
  coinbase: { official: ['coinbase.com'] },
};

/** "de", "co.uk", "com.au": a country-code suffix that isn't a known abuse TLD. */
function isCountrySuffix(suffix: string): boolean {
  const parts = suffix.split('.');
  const cc = parts[parts.length - 1]!;
  return cc.length === 2 && parts.length <= 2 && !ABUSE_TLD.has(cc);
}

function isOfficial(host: string, name: string, brand: Brand): boolean {
  if (brand.official.some((d) => host === d || host.endsWith(`.${d}`))) return true;
  if (!brand.countrySites) return false;
  const site = splitDomain(registrableDomain(host));
  return site.name === name && isCountrySuffix(site.suffix);
}

/** Fold visual tricks: rn→m, vv→w, digits→letters, i/1/l→l. */
export function skeleton(label: string): string {
  return label
    .replace(/rn/g, 'm')
    .replace(/vv/g, 'w')
    .replace(/0/g, 'o')
    .replace(/[1il|]/g, 'l')
    .replace(/3/g, 'e')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/-/g, '');
}

/**
 * Fold a host label to plain Latin for comparison: strip diacritics
 * (NFKD + combining marks), lowercase, map Cyrillic/Greek lookalikes.
 */
export function foldConfusables(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(HOMOGLYPH_RE, (ch) => HOMOGLYPHS[ch] ?? ch);
}

export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]!);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

/** Hostnames, matched only from the start of a host token (never mid-way through "a.a.a…"). */
const DOMAIN = /(?<![a-z0-9.-])((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24})\b/g;

/** Returns the first lookalike hostname impersonating a known brand, else null. */
export function detectLookalikeDomain(deob: string): string | null {
  for (const m of deob.matchAll(DOMAIN)) {
    const host = m[1]!;
    const labels = host.split('.');
    if (labels.length < 2) continue;
    for (const [brand, spec] of Object.entries(BRANDS)) {
      if (isOfficial(host, brand, spec)) continue;
      const brandSkel = skeleton(brand);
      // Long, distinctive brands tolerate typos and extra words
      // ("steamcomunity", "steamcommunity-trade"); short ones only exact visual
      // tricks or a hyphenated brand part ("dlscord", "discord-nitro"), so
      // "finance" never matches "binance" and "discordbots" stays clean.
      const long = brand.length >= 11;
      for (const label of labels.slice(0, -1)) {
        const skel = skeleton(label);
        const parts = label.split('-').map(skeleton);
        const impersonates =
          skel === brandSkel ||
          parts.includes(brandSkel) ||
          (long && skel.includes(brandSkel)) ||
          (long && editDistance(skel, brandSkel, 2) <= 2);
        if (impersonates) return host;
      }
    }
  }
  return null;
}

const CONFUSABLES = Object.keys(HOMOGLYPHS).join('');
const CONFUSABLE_RE = new RegExp(`[${CONFUSABLES}]`, 'u');
const RAW_HOST = new RegExp(
  `(?<![a-z0-9${CONFUSABLES}.-])(?:[a-z0-9${CONFUSABLES}](?:[a-z0-9${CONFUSABLES}-]{0,61}[a-z0-9${CONFUSABLES}])?\\.)+[a-z${CONFUSABLES}]{2,24}`,
  'gu',
);
const ONLY_CONFUSABLE = new RegExp(`^[${CONFUSABLES}0-9-]+$`, 'u');

/**
 * Mixed-script hostname in the RAW text: "stеamcommunity.com" with a
 * Cyrillic "е". Must run before normalizeText(), whose homoglyph fold would
 * turn it into the genuine domain. Any brand, any host: a Latin label with
 * Cyrillic/Greek lookalikes mixed in (or an all-lookalike label next to a
 * Latin one) has no innocent use. All-Cyrillic hosts (яндекс.рф) never match.
 */
export function detectHomoglyphDomain(text: string): string | null {
  const raw = text.normalize('NFKC').replace(ZERO_WIDTH, '').toLowerCase();
  // No lookalike letters at all: nothing to find, skip the host scan.
  if (!CONFUSABLE_RE.test(raw)) return null;
  for (const m of raw.matchAll(RAW_HOST)) {
    const host = m[0];
    if (!CONFUSABLE_RE.test(host)) continue;
    const labels = host.split('.');
    const prefix = raw.slice(Math.max(0, (m.index ?? 0) - 8), m.index ?? 0);
    const explicit = /https?:\/\/$/.test(prefix) || /^www\d?\./.test(host);
    if (!explicit && !isDelegatedTld(labels[labels.length - 1]!)) continue;
    const latin = (l: string) => /[a-z]/.test(l);
    const mixedLabel = labels.some((l) => latin(l) && CONFUSABLE_RE.test(l));
    const mixedHost =
      labels.some((l) => ONLY_CONFUSABLE.test(l) && CONFUSABLE_RE.test(l)) &&
      labels.some((l) => latin(l) && !CONFUSABLE_RE.test(l));
    if (mixedLabel || mixedHost) return host;
  }
  return null;
}

// Scam families (each needs TWO specific cues, never a keyword alone)

/** Direct "talk to me" cues used by support/recovery/giveaway scams. */
const DIRECT_CONTACT =
  /\b(?:add me|dm me|message me|msg me|contact (?:me|us)|send me a (?:friend request|message|dm)|accept my (?:friend )?request|reach (?:me|out to (?:me|him|her|them))|contact (?:him|her|them)|text me|write (?:to )?me|inbox me)\b/;
/** A non-leading @handle (a leading one is just a reply mention). */
const HANDLE_MENTION = /(?<!^)(?<![\w@])@[a-z0-9_]{4,32}\b/;

/** Fake support: "your account has been reported… add me to resolve". */
const ACCOUNT_THREAT =
  /\b(?:your|ur)\s+(?:\w+\s+){0,2}?account\s+(?:has been|have been|was|is|will be|got|is being)\s+(?:temporarily\s+|permanently\s+)?(?:reported|flagged|suspended|locked|restricted|banned|disabled|limited|terminated|compromised)\b|\b(?:pending|imminent)\s+(?:ban|suspension|termination)\b|\byou will be (?:permanently\s+)?(?:banned|suspended|locked)\b|\b(?:i|we|my (?:little )?(?:brother|sister|friend|son|cousin))\s+(?:have\s+|just\s+)?(?:accidentally|accidently|mistakenly|by mistake)\s+(?:reported|flagged|banned)\s+(?:your|ur|you)\b|\breported\s+(?:your|ur)\s+(?:\w+\s+)?account\s+by\s+(?:mistake|accident)\b/;

/** The fake fixer in "I accidentally reported you… contact the Steam admin". */
const FAKE_ADMIN_CONTACT =
  /\b(?:contact|message|msg|add|dm|write to|reach out to|talk to|text)\s+(?:the\s+|a\s+|an\s+)?(?:steam\s+|valve\s+|discord\s+|official\s+|community\s+)?(?:admin|administrator|moderator|support|staff|employee|agent)s?\b/;
/** "discord: steamadmin_7731", "discord is admin.valve#0001": a labelled handle, not the word "discord". */
const DISCORD_HANDLE = /\bdiscord\s*(?::|-|\bis\b|\bid\b|\btag\b)\s*@?[a-z0-9_.]*[_\d.#][a-z0-9_.#]*/;

/** Recovery: a recovery claim about a stolen/lost asset … */
const RECOVERY_CLAIM =
  /\b(?:recover(?:s|ed|ing|y)?|retriev(?:e|es|ed|al)|restor(?:e|es|ed)|get (?:it|them|(?:your|ur|my)\s+[\w\s]{0,20}?)\s*back|got (?:it|them|my\s+[\w\s]{0,20}?)\s*back)\b/;
const RECOVERY_ASSET =
  /\b(?:stolen|lost|scammed|hacked|locked|frozen|missing)\s+(?:\w+\s+)?(?:funds?|crypto|coins?|btc|bitcoin|eth|usdt|tokens?|money|wallets?|accounts?|nfts?|assets?|investments?)\b/;

/** Wallet drainer: "wallet is out of sync" + an action or a link … */
const WALLET_ALERT =
  /\b(?:wallet|metamask|trust ?wallet|seed phrase|recovery phrase)\s+(?:is\s+|has been\s+|was\s+)?(?:out of sync|not synchroni[sz]ed|desynchroni[sz]ed|compromised|flagged|suspended|deactivated|blocked)\b/;
const WALLET_ACTION =
  /\b(?:validate|rectify|synchroni[sz]e|resync|re-sync|revalidate|migrate|whitelist)\s+(?:it|your|ur|the)?\s*(?:wallet|tokens?|funds)?\s*(?:at|on|via|using|here|now|through)\b/;
/** … or a drainer-shaped URL on a high-abuse TLD. */
const URL_RE = /\b((?:[a-z0-9-]+\.)+([a-z]{2,24}))(\/[^\s]*)?/g;
const DRAINER_WORD = /claim|airdrop|connect-?wallet|wallet-?connect|rectify|validate|dapp-?sync|wallet-?sync|revoke|unlock-?wallet/;
const ABUSE_TLD = new Set([
  'xyz', 'top', 'app', 'site', 'online', 'live', 'click', 'link', 'claims', 'cfd', 'sbs', 'lol',
  'icu', 'buzz', 'monster', 'rest', 'shop', 'vip', 'fun', 'space', 'website', 'pw', 'tk', 'ml',
  'ga', 'cf', 'gq', 'cc', 'ru',
]);

/** Giveaway: "you've been selected as a winner" + any contact cue. */
const WINNER =
  /\b(?:you(?:'ve| have)?\s+(?:been\s+)?(?:selected|chosen|picked)\s+(?:as|to)\b|you(?: are| r| re|'re)\s+(?:one of\s+)?(?:our|the|a)\s+(?:lucky\s+)?winners?\b|selected as (?:one of (?:our|the)\s+)?(?:lucky\s+)?winners?\b|congrat\w*,?\s+you(?: have|'ve)?\s+won\b|claim (?:your|ur) (?:prize|reward|gift|winnings)\b)/;
const MESSAGING_WORD = new RegExp(`\\b${MESSAGING_APP}\\b`);
const LOOSE_CONTACT = /\b(?:dm|inbox|message|text|contact)\b/;

/** Adult lure: platform-censorship evasion, or a profile pointer + suggestive cue. */
const CENSOR_EVASION =
  /\bwhere\s+(?:twitter|x|tiktok|tt|instagram|ig|insta|youtube|yt|reddit|facebook|fb|they|mods|the mods)\s+(?:can'?t|cannot|can not|won'?t|doesn'?t|don'?t)\s+(?:see|find|ban|show|delete|censor)\b|\b(?:uncensored|unfiltered)\s+(?:pics|content|vids?|videos|version)\b/;
const PROFILE_POINTER =
  /(?:👉|👆|👇|⬆️?|➡️?|→)\s*(?:my\s+)?(?:profile|page|bio|pfp|account)\b|\b(?:my|on my)\s+(?:profile|page|pfp)\s*(?:👉|👆|👇|⬆️?|➡️?|💦|🍑|🔞)/u;
const SUGGESTIVE =
  /🥵|💦|🍑|🔞|😈|🍆|👅|💋|\b(?:lonely|horny|naughty|spicy|nudes?|sexy|18\+|hot pics|private pics|real pics)\b/u;

export interface ScamFamilies {
  fakeSupport: boolean;
  recovery: boolean;
  walletDrainer: boolean;
  giveaway: boolean;
  adultLure: boolean;
}

function detectDrainerUrl(deob: string): boolean {
  for (const m of deob.matchAll(URL_RE)) {
    const [, host, tld, path = ''] = m;
    const labels = host!.split('.').slice(0, -1).join('.');
    if (ABUSE_TLD.has(tld!) && (DRAINER_WORD.test(labels) || DRAINER_WORD.test(path))) return true;
    if (/wallet/.test(labels) && /rectify|validate|sync|restore|connect|unlock/.test(labels)) return true;
  }
  return false;
}

export function detectScamFamilies(deob: string, contactFound: boolean, lure: boolean): ScamFamilies {
  const contact = contactFound || DIRECT_CONTACT.test(deob);
  const hasDomain = /\b(?:[a-z0-9-]+\.)+[a-z]{2,24}\b/.test(deob);
  return {
    fakeSupport: ACCOUNT_THREAT.test(deob) && (contact || FAKE_ADMIN_CONTACT.test(deob) || DISCORD_HANDLE.test(deob)),
    recovery:
      RECOVERY_CLAIM.test(deob) && RECOVERY_ASSET.test(deob) && (contact || HANDLE_MENTION.test(deob)),
    walletDrainer:
      (WALLET_ALERT.test(deob) && (WALLET_ACTION.test(deob) || hasDomain)) || detectDrainerUrl(deob),
    giveaway: WINNER.test(deob) && (contact || MESSAGING_WORD.test(deob) || LOOSE_CONTACT.test(deob)),
    adultLure:
      CENSOR_EVASION.test(deob) ||
      ((PROFILE_POINTER.test(deob) || lure) && SUGGESTIVE.test(deob)),
  };
}

// Combined analysis

export interface ScamAnalysis extends ScamFamilies {
  contactHandoff: boolean;
  testimonial: boolean;
  /** Payout claim vouching for a person ("got my second payout, she is amazing"). */
  payoutShill: boolean;
  lure: boolean;
  /** First matching spam phrase, if any. */
  spamPhrase: string | undefined;
  /** Lure / spam phrase / contact pattern only visible after normalization. */
  evasion: boolean;
  lookalikeDomain: string | null;
  /** Contact handles, phone numbers and advisor names, for chain detection. */
  targets: string[];
  /** Praise for a person (vouch, "helped me", profit or payout claim). */
  praise: boolean;
  /** Warns about a scam or bots ("Mrs X is a scam, report them"). */
  warning: boolean;
  /** Honorific advisors and contact handles, for repeated-advisor rings. */
  ringTargets: string[];
  /** Explicit profit / payout result cue for split-role reply-chain detection. */
  profitBait: boolean;
  /** Mentor/expert recommendation or vouch cue for split-role reply-chain detection. */
  mentorVouch: boolean;
  /** Off-platform app plus a concrete handle, phone number or messaging link. */
  targetedHandoff: boolean;
}

/** Scam analysis of a comment's first MAX_SCAN_CHARS characters (see ./limits). */
export const analyzeScam = memo((text: string) => computeScam(scanSlice(text)));

function computeScam(text: string): ScamAnalysis {
  const norm = normalizeText(text);
  const { text: deob, runs } = deobfuscate(norm);

  const contact = detectContactHandoff(deob);
  const testimonial = detectTestimonial(norm, text.normalize('NFKC'));
  const lure = lureIn(deob, runs);
  const spamPhrase = spamPhraseIn(deob, runs);
  const decodedHosts = /xn--/i.test(text)
    ? extractUrls(text).map((url) => decodePunycodeHost(url.host)).join(' ')
    : '';
  const offPlatformApp =
    MESSAGING_WORD.test(deob) ||
    /\b(?:t|telegram)\.me\/|\bwa\.me\/|\bchat\.whatsapp\.com\/|\bsignal\.me\/|\btg\s*[:-]|\b(?:instagram|insta|facebook|discord)\b/.test(deob);

  // Evasion: the same detectors on plain lower-cased text find nothing.
  let evasion = false;
  if (lure || spamPhrase || contact.found) {
    const plain = text.toLowerCase().replace(/\s+/g, ' ');
    evasion =
      !(lure && lureIn(plain, [])) &&
      !(spamPhrase && spamPhraseIn(plain, [])) &&
      !(contact.found && detectContactHandoff(plain).found);
  }

  return {
    contactHandoff: contact.found,
    testimonial: testimonial.found,
    payoutShill: testimonial.payoutShill,
    ...detectScamFamilies(deob, contact.found, lure),
    lure,
    spamPhrase,
    evasion,
    // Raw-text homoglyph check first: normalization would erase it.
    lookalikeDomain:
      detectHomoglyphDomain(text) ??
      detectHomoglyphDomain(decodedHosts) ??
      detectLookalikeDomain(deob),
    targets: [...contact.targets, ...testimonial.targets],
    praise: testimonial.praise,
    warning: isWarning(norm),
    ringTargets: [...contact.targets.filter((t) => t.startsWith('contact:')), ...testimonial.ringTargets],
    profitBait: testimonial.profitBait,
    mentorVouch: testimonial.mentorVouch,
    targetedHandoff: offPlatformApp && contact.targets.length > 0,
  };
}
