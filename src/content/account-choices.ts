import type { DetectionResult, ExtractedData } from '../types';
import { accountKey, type AccountChoices } from '../utils/local-state';

function locallyTrusted(result: DetectionResult): DetectionResult {
  return {
    ...result,
    trustScore: 100,
    suspicionLevel: 'low',
    flags: [],
    recommendation: 'Trusted locally by you.',
    reason: 'Trusted locally by you.',
    coordinated: false,
    details: { ...result.details, heuristicScore: 100, suspicionScore: 0, behaviorScore: 0 },
  };
}

/** Trust is a display-only override; the original shared-engine map is untouched. */
export function applyTrustedAccounts(
  map: Map<string, DetectionResult>,
  choices: AccountChoices,
): Map<string, DetectionResult> {
  if (choices.trusted.length === 0) return map;
  const trusted = new Set(choices.trusted);
  const display = new Map(map);
  for (const [username, result] of display) {
    if (trusted.has(accountKey(result.data.platform, username))) display.set(username, locallyTrusted(result));
  }
  return display;
}

export function isHiddenAccount(data: Pick<ExtractedData, 'platform' | 'username'>, choices: AccountChoices): boolean {
  return choices.hidden.includes(accountKey(data.platform, data.username));
}
