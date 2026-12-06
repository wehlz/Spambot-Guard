import type { ExtractedData } from '../../types';

export type SubjectFields = Pick<ExtractedData, 'username' | 'content' | 'timestamp' | 'profileLink' | 'metadata'>;

/** The page subject, or null when neither an author nor their text was found. */
export function subject(platform: string, fields: SubjectFields): ExtractedData | null {
  if (!fields.username && !fields.content) return null;
  return { ...fields, platform, url: location.href };
}
