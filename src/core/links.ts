/**
 * Links whose visible text names one site while the link opens another:
 * "paypal.com" pointing at a phishing host. The content script reads the
 * real destination from the anchor and unwraps redirectors first, all
 * locally; this module only compares sites.
 */
import type { PageLink } from '../types';
import { extractUrls, pageHost, registrableDomain } from './urls';

/** Different domains, same owner: never a disguise. */
const SAME_OWNER: Record<string, string> = {
  'youtu.be': 'youtube.com',
  'twitter.com': 'x.com',
  'redd.it': 'reddit.com',
  'steampowered.com': 'steamcommunity.com',
  'discord.gg': 'discord.com',
  'discordapp.com': 'discord.com',
  'wikipedia.org': 'wikipedia.org',
};

/** Shorteners hide the target and can't be resolved offline; archives mirror other sites on purpose. */
const OPAQUE = new Set([
  't.co', 'bit.ly', 'tinyurl.com', 'ow.ly', 'buff.ly', 'lnkd.in', 'is.gd', 'rebrand.ly', 'cutt.ly', 'shorturl.at',
  'archive.org', 'archive.ph', 'archive.is', 'archive.today', 'archive.li', 'ghostarchive.org', '12ft.io',
]);

const site = (host: string) => {
  const domain = registrableDomain(host);
  return SAME_OWNER[domain] ?? domain;
};

/** The first link whose text is a bare URL for a different site than it opens. */
export function disguisedLink(links: readonly PageLink[] | undefined): { shown: string; opens: string } | null {
  for (const link of links ?? []) {
    const text = link.text.trim().replace(/(?:…|\.\.\.)$/, '');
    if (/\s/.test(text)) continue;
    const shown = extractUrls(text)[0];
    const opensHost = pageHost(link.href);
    if (!shown || !opensHost) continue;
    const opens = site(opensHost);
    if (OPAQUE.has(opens) || OPAQUE.has(registrableDomain(opensHost))) continue;
    const shownSite = site(shown.cleanHost);
    if (shownSite !== opens) return { shown: shownSite, opens };
  }
  return null;
}

/** Destination hosts, for lookalike checks on links whose text hides them. */
export function linkHosts(links: readonly PageLink[] | undefined): string[] {
  return (links ?? []).map((l) => pageHost(l.href)).filter(Boolean);
}
