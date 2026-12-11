/**
 * Detection Engine – runs heuristics, scoring, and returns a full result.
 * Optionally accepts a page batch for coordinated-behavior analysis.
 */
import type { CheckSummary, DetectionResult, ExtractedData } from '../types';
import {
  detectCoordinatedBehavior,
  enrichWithCoordination,
  type CoordinatedResult,
} from './coordinator';
import { getContextLabels } from './context-labels';
import { hasManipulativeFraming } from './framing';
import { analyzeHeuristics, anchorDestinations } from './heuristics';
import { buildReason, scoreHeuristics } from './scorer';
import { destinationHost, extractUrls, registrableDomain } from './urls';

/**
 * Run full detection pipeline on extracted page data.
 * Pass `batch` (page comments) to include coordinated-behavior flags.
 * Never throws — returns a neutral medium result on failure.
 */
export function runDetection(
  data: ExtractedData,
  batch?: ExtractedData[],
): DetectionResult {
  try {
    const heuristic = analyzeHeuristics(data);
    const scored = scoreHeuristics(heuristic);
    const flags = [...new Set(scored.flags)];
    // Neutral context (state media / satire): attached AFTER scoring and
    // never fed back into it.
    const contextLabels = getContextLabels(data);
    // What was checked (tooltip explainability): computed alongside, never
    // fed back into scoring.
    const textLinks = extractUrls(data.content);
    const textSites = new Set(textLinks.map((url) => registrableDomain(destinationHost(url.normalized))));
    const anchorOnly = [...anchorDestinations(data)].filter((site) => !textSites.has(site)).length;
    const checkSummary: CheckSummary = {
      contentSignals: flags.length,
      links: textLinks.length + anchorOnly,
      spoofedLinks: flags.filter((f) => f.startsWith('Lookalike')).length,
      emphaticFraming: hasManipulativeFraming(data.content),
    };

    const base: DetectionResult = {
      ...(contextLabels.length > 0 ? { contextLabels } : {}),
      checkSummary,
      trustScore: scored.trustScore,
      suspicionLevel: scored.suspicionLevel,
      recommendation: scored.recommendation,
      flags,
      data,
      reason: buildReason(flags, scored.trustScore),
      coordinated: false,
      details: {
        heuristicScore: scored.trustScore,
        suspicionScore: heuristic.score,
        ...(scored.independentTrust !== undefined ? { independentTrust: scored.independentTrust } : {}),
      },
    };

    if (batch && batch.length >= 3) {
      // Same per-user evidence path as the page pipeline: `data` is only
      // penalized for signals it was actually part of.
      const coordinated: CoordinatedResult = detectCoordinatedBehavior(
        batch,
        data.platform,
      );
      return enrichWithCoordination(base, coordinated);
    }

    return base;
  } catch {
    // Never show a made-up score next to a real person: no badge at all.
    return {
      skipped: true,
      trustScore: 100,
      suspicionLevel: 'low',
      recommendation: '',
      flags: [],
      data,
      reason: 'Analysis failed; not shown.',
      details: { heuristicScore: 100 },
    };
  }
}
