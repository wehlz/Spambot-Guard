/**
 * Spoofed news / reference domains: Cyrillic or Greek lookalikes,
 * Punycode (xn--) spoofs, visual digit tricks (reuter5.com) and the
 * "Doppelgänger" pattern of an exact outlet name on a throwaway TLD
 * (washingtonpost.pm, spiegel.ltd). Real outlets, their subdomains
 * (world.reuters.com) and their country editions (forbes.it, dw.de) never
 * fire: only exact ASCII names are trusted, and plain TLD changes count only
 * on TLDs that legitimate outlets do not use.
 */
import { memo } from './memo';
import { editDistance, foldConfusables, skeleton } from './scam';
import { decodePunycodeHost, extractUrls, registrableDomain, splitDomain } from './urls';

/** Registrable domains of major news / reference outlets. */
export const PROTECTED_NEWS_DOMAINS = [
  'reuters.com', 'apnews.com', 'bbc.com', 'bbc.co.uk', 'nytimes.com', 'washingtonpost.com',
  'wsj.com', 'theguardian.com', 'cnn.com', 'npr.org', 'bloomberg.com', 'ft.com', 'forbes.com',
  'aljazeera.com', 'dw.com', 'cbc.ca', 'abc.net.au', 'economist.com', 'politico.com',
  'axios.com', 'usatoday.com', 'latimes.com', 'nbcnews.com', 'cbsnews.com', 'foxnews.com',
  'theatlantic.com', 'time.com', 'lemonde.fr', 'spiegel.de', 'bild.de', 'welt.de', 'faz.net',
  't-online.de', 'lefigaro.fr', 'corriere.it', 'elpais.com', 'wikipedia.org',
] as const;

/** Throwaway TLDs used by documented outlet clones (EU DisinfoLab "Doppelgänger"). */
// Generic news-ish TLDs (.news, .world, .today, .live) are left out on
// purpose: outlets register those themselves.
const DOPPELGANGER_TLDS = new Set([
  'ltd', 'pm', 'pics', 'vip', 'life', 'cfd', 'top', 'xyz', 'icu', 'sbs', 'buzz', 'online',
  'site', 'click',
]);

const PROTECTED = PROTECTED_NEWS_DOMAINS.map((domain) => {
  const { name, suffix } = splitDomain(domain);
  return { domain, name, suffix, fold: foldConfusables(name), skel: skeleton(name) };
});

const NON_ASCII = /[^\x00-\x7f]/;

/** Edit budget for non-ASCII / Punycode lookalikes, by outlet-name length. */
const budget = (len: number) => (len >= 6 ? 2 : len >= 4 ? 1 : 0);

/**
 * First host in `text` that spoofs a protected outlet, as written; else null.
 */
const spoofMemo = memo(computeSpoof);

export function detectSpoofedNewsDomain(text: string | null | undefined): string | null {
  return text ? spoofMemo(text) : null;
}

function computeSpoof(text: string): string | null {
  for (const url of extractUrls(text)) {
    const host = url.host;
    const reg = registrableDomain(host);
    // Exact ASCII outlet domain or one of its subdomains: always genuine.
    if (PROTECTED.some((p) => reg === p.domain)) continue;

    const unicodeHost = decodePunycodeHost(host);
    const nonAscii = NON_ASCII.test(unicodeHost);
    const { name, suffix } = splitDomain(registrableDomain(unicodeHost));
    if (!name) continue;
    const folded = foldConfusables(name);

    for (const p of PROTECTED) {
      if (nonAscii) {
        // Cyrillic/Greek/accented or xn-- host that folds onto an outlet name.
        if (folded === p.fold || editDistance(folded, p.fold, budget(p.name.length)) <= budget(p.name.length)) {
          return host;
        }
        continue;
      }
      // ASCII: visual tricks only (reuter5, rn→m), never plain typos.
      if (name !== p.name && p.name.length >= 5 && skeleton(name) === p.skel) return host;
      // Exact outlet name on a throwaway TLD.
      if (name === p.name && suffix !== p.suffix && p.name.length >= 3 && DOPPELGANGER_TLDS.has(suffix)) {
        return host;
      }
    }
  }
  return null;
}
