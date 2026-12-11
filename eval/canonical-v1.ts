/**
 * Frozen eval identity canonicalizer, version 1.
 *
 * These functions define persisted author hashes, comment keys and page
 * fingerprints (and so threadIds). They intentionally do not import the live
 * detection normalizers: changing detection must never orphan an existing
 * label. v1 is the text normalization the pool and every label up to engine
 * 1.1.5 were ingested with (no quote folding; detection later added it).
 * Never edit it: add a v2 alongside instead.
 */
export const EVAL_CANONICALIZER_VERSION = 1 as const;

const ZERO_WIDTH = /[\u200b-\u200d\u2060\ufeff\u00ad]/g;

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
const GENUINE_CYRILLIC_GREEK = new RegExp(`(?![${HOMOGLYPH_CLASS}])[\\p{Script=Cyrillic}\\p{Script=Greek}]`, 'u');
const WORD_TOKEN = /[\p{L}\p{M}\p{N}]+/gu;

function foldDisguisedLatin(lower: string): string {
  if (!HAS_HOMOGLYPH.test(lower)) return lower;
  const foreignText = GENUINE_CYRILLIC_GREEK.test(lower);
  return lower.replace(WORD_TOKEN, (token) => {
    if (!HAS_HOMOGLYPH.test(token)) return token;
    if (!/[a-z]/.test(token) && foreignText) return token;
    return token.replace(HOMOGLYPH_RE, (ch) => HOMOGLYPHS[ch] ?? ch);
  });
}

/** Frozen copy of the v1 text identity used by all existing ckey decisions. */
export function evalCanonicalText(text: string): string {
  return foldDisguisedLatin(text.normalize('NFKC').replace(ZERO_WIDTH, '').toLowerCase())
    .replace(/\s+/g, ' ')
    .trim();
}

/** Frozen copy of the v1 username identity used by persisted author hashes. */
export function evalCanonicalUsername(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw.replace(/\s+/g, ' ').trim().replace(/^(u\/|@)/i, '').toLowerCase();
}

/**
 * Frozen v1 author identity behind every persisted authorHash and ckey. v1
 * canonicalized the handle twice (callers and authorHashOf both did), which
 * differs from a single pass for handles like "@ name" or "@@name".
 */
export function evalAuthorIdentity(raw: string | null | undefined): string {
  return evalCanonicalUsername(evalCanonicalUsername(raw));
}

const PLATFORM_DEFAULT_HANDLE: Record<string, RegExp> = {
  tiktok: /^user\d{6,}[a-z0-9]*$/i,
  youtube: /^user-[a-z0-9]{6,}$/i,
  reddit: /^[A-Z][a-z]+[-_][A-Z][a-z]+[-_]\d{1,5}$/,
};

/** Frozen v1 handle trait; traits shown to labelers must remain reproducible. */
export function evalIsPlatformDefaultHandle(username: string | null | undefined, platform: string): boolean {
  const re = PLATFORM_DEFAULT_HANDLE[platform];
  if (!re || !username) return false;
  return re.test(username.trim().replace(/^(u\/|@)/i, ''));
}
