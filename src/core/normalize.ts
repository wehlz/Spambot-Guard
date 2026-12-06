/**
 * Canonical username form used for every map key and comparison.
 * Strips @/u/ prefixes, collapses whitespace, lowercases.
 */
export function normalizeUsername(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(u\/|@)/i, '')
    .toLowerCase();
}
