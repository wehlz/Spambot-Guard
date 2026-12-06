/**
 * The README documents every scoring rule. These tests fail CI when the
 * README and the code disagree, so the published tables stay auditable.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: {} }));

import {
  COORDINATION_RULES,
  COORDINATION_SIGNALS,
  HEURISTIC_SIGNALS,
  suspicionLevelFromTrust,
} from '../src/core';
import { RETRY_AFTER_FAILURE_MS } from '../src/content/config-manager';
import { EVAL_END, EVAL_START, renderReadmeEvalBlock } from '../eval/readme-block';

const README = readFileSync('README.md', 'utf8');

/** Table rows as arrays of trimmed cells. */
const rows = README.split('\n')
  .filter((l) => l.startsWith('| '))
  .map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));

const rowFor = (flag: string) => rows.find((r) => r[0] === flag);

describe('README scoring tables match src/core', () => {
  it.each(HEURISTIC_SIGNALS.map((s) => [s.flag, s.points] as const))(
    'heuristic "%s" is documented as +%i',
    (flag, points) => {
      const row = rowFor(flag);
      expect(row, `missing README row for "${flag}"`).toBeDefined();
      expect(row![1]).toBe(`+${points}`);
    },
  );

  it.each(COORDINATION_SIGNALS.map((s) => [s.flag, s.confidence!, s.points] as const))(
    'coordination "%s" is documented as %s / −%i',
    (flag, confidence, points) => {
      const row = rowFor(flag);
      expect(row, `missing README row for "${flag}"`).toBeDefined();
      expect(row![1]).toBe(confidence);
      expect(row![2]).toBe(`−${points}`);
    },
  );

  it('documents the stacking rules', () => {
    expect(README).toContain(`+${COORDINATION_RULES.multiSignalBonus} for\neach additional distinct signal`);
    expect(README).toContain(`capped at **−${COORDINATION_RULES.maxPenalty}**`);
  });

  it('documents the badge thresholds the scorer uses', () => {
    expect([100, 70, 69, 40, 39, 0].map(suspicionLevelFromTrust)).toEqual([
      'low', 'low', 'medium', 'medium', 'high', 'high',
    ]);
    expect(rowFor('70–100')?.[2]).toBe('Safe');
    expect(rowFor('40–69')?.[2]).toBe('Caution');
    expect(rowFor('0–39')?.[2]).toBe('Likely automated');
  });

  it('documents the remote-config retry interval', () => {
    expect(README).toContain(`**waits ${RETRY_AFTER_FAILURE_MS / 3_600_000} hours**`);
  });
});

describe('README permissions table matches the manifest', () => {
  const wxt = readFileSync('wxt.config.ts', 'utf8');
  const declared = [...(wxt.match(/^\s*permissions: \[([^\]]*)\]/m)?.[1] ?? '').matchAll(/'([^']+)'/g)].map(
    (m) => m[1]!,
  );

  it('documents exactly the declared API permissions', () => {
    expect(declared).toEqual(['storage']);
    const documented = rows.map((r) => r[0]!).filter((c) => /^`[a-zA-Z]+`$/.test(c)).map((c) => c.slice(1, -1));
    expect(documented).toEqual(declared);
  });

  it('requests no host access beyond the five sites (not even the config host) and never <all_urls>', () => {
    expect(wxt).not.toContain('raw.githubusercontent.com');
    expect(rowFor('Host access to `raw.githubusercontent.com`')).toBeUndefined();
    expect(README).toContain('needs no host\npermission');
    expect(wxt).not.toMatch(/'<all_urls>'/);
  });
});

describe('README evaluation block', () => {
  it('matches the committed eval/results/latest.json (run `npm run eval:readme`)', () => {
    const report = JSON.parse(readFileSync('eval/results/latest.json', 'utf8'));
    const start = README.indexOf(EVAL_START);
    const end = README.indexOf(EVAL_END) + EVAL_END.length;
    expect(start).toBeGreaterThan(-1);
    expect(README.slice(start, end)).toBe(renderReadmeEvalBlock(report));
  });

  it('labels synthetic-only results as a seed benchmark', () => {
    expect(README).toContain('Seed benchmark — synthetic data');
  });
});
