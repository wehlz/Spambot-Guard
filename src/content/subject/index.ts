import type { ExtractedData, SupportedPlatform } from '../../types';
import { extractReddit } from './reddit';
import { extractSteam } from './steam';
import { extractTikTok } from './tiktok';
import { extractTwitter } from './twitter';
import { extractYouTube } from './youtube';

/**
 * The page's subject (video channel, post author, tweet author, profile
 * owner) with that author's own text. Null when the page has none.
 */
export const extractSubject: Record<Exclude<SupportedPlatform, 'unknown'>, () => ExtractedData | null> = {
  youtube: extractYouTube,
  reddit: extractReddit,
  twitter: extractTwitter,
  tiktok: extractTikTok,
  steam: extractSteam,
};
