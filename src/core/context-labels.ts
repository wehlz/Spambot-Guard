/**
 * Neutral source-context labels: is the AUTHOR a state-media / satire
 * outlet, or does the comment LINK to one? Exact matches against the
 * bundled list in ./data/source-context. Informational only: callers attach
 * the labels to a result WITHOUT touching trustScore, suspicionLevel or
 * flags, and nothing here is a statement about truth.
 */
import type { ContextLabel, ExtractedData } from '../types';
import { SOURCE_CONTEXT, type SourceEntry } from './data/source-context';
import { handleFromProfileLink } from './impersonation';
import { normalizeUsername } from './normalize';
import { extractUrls, registrableDomain } from './urls';

export const SOURCE_CONTEXT_NOTE = 'Source context only — does not affect bot score.';

const PILL: Record<SourceEntry['kind'], string> = {
  'state-media': 'State media',
  satire: 'Satire',
};

const byHandle = new Map<string, SourceEntry>();
const byDomain = new Map<string, SourceEntry>();
for (const entry of SOURCE_CONTEXT) {
  for (const h of entry.handles) byHandle.set(h.toLowerCase(), entry);
  for (const d of entry.domains) byDomain.set(d.toLowerCase(), entry);
}

function describe(entry: SourceEntry, via: ContextLabel['via'], source: string): string {
  const what =
    entry.kind === 'state-media'
      ? `${entry.name}, a state-affiliated outlet${entry.country ? ` (${entry.country})` : ''}`
      : `${entry.name}, a satire publication`;
  return via === 'account' ? `This account is ${what}.` : `Links to ${source}: ${what}.`;
}

function label(entry: SourceEntry, via: ContextLabel['via'], source: string): ContextLabel {
  return { kind: entry.kind, label: PILL[entry.kind], source, via, detail: describe(entry, via, source) };
}

/** Context labels for one extracted comment / post. Account labels come first. */
export function getContextLabels(data: Pick<ExtractedData, 'username' | 'content' | 'profileLink'>): ContextLabel[] {
  const out: ContextLabel[] = [];
  const seen = new Set<string>();
  const add = (l: ContextLabel) => {
    const key = `${l.kind}|${l.via}|${l.source}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(l);
    }
  };

  for (const handle of [normalizeUsername(data.username), handleFromProfileLink(data.profileLink).toLowerCase()]) {
    const entry = handle ? byHandle.get(handle) : undefined;
    if (entry) add(label(entry, 'account', `@${handle}`));
  }

  for (const url of extractUrls(data.content)) {
    const site = registrableDomain(url.cleanHost);
    const entry = byDomain.get(url.cleanHost) ?? byDomain.get(site);
    if (entry) add(label(entry, 'link', site));
  }
  return out;
}
