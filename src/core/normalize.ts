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

/**
 * Handles the platform assigns to everyone who never picks one. They say
 * nothing about the person behind them, so username checks give them zero
 * weight:
 *  - TikTok: `user` + digits (user8273649182)
 *  - YouTube: `@user-` + a random suffix (@user-qx7rk2mf9z)
 *  - Reddit: `Adjective_Noun_1234` / `Adjective-Noun-1234` (case-sensitive:
 *    the generator capitalizes both words)
 */
const PLATFORM_DEFAULT_HANDLE: Record<string, RegExp> = {
  tiktok: /^user\d{6,}[a-z0-9]*$/i,
  youtube: /^user-[a-z0-9]{6,}$/i,
  reddit: /^[A-Z][a-z]+[-_][A-Z][a-z]+[-_]\d{1,5}$/,
};

export function isPlatformDefaultHandle(username: string | null | undefined, platform: string): boolean {
  const re = PLATFORM_DEFAULT_HANDLE[platform];
  if (!re || !username) return false;
  return re.test(username.trim().replace(/^(u\/|@)/i, ''));
}
