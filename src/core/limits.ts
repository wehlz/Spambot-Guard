/**
 * How much of one comment the text detectors read. Scam cues sit at the
 * start of a comment, while a 10,000-character wall of "1.1.1…" exists only
 * to slow regex engines down. Shape checks that are linear (length, link
 * count, emoji) still see the whole comment.
 */
export const MAX_SCAN_CHARS = 3_000;

/** The first MAX_SCAN_CHARS characters of `text`. */
export function scanSlice(text: string): string {
  return text.length > MAX_SCAN_CHARS ? text.slice(0, MAX_SCAN_CHARS) : text;
}
