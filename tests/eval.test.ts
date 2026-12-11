import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  binaryMetrics,
  collapseAccountPredictions,
  computeMetrics,
  confusion,
  flagKey,
  rocAuc,
  wilson,
} from '../eval/metrics';
import { predict } from '../eval/run';
import { snapshotToRecords } from '../eval/import-snapshot';
import { buildSnapshot } from '../src/core';
import type { Prediction } from '../eval/types';

function p(label: 'bot' | 'human', trustScore: number, flags: string[] = []): Prediction {
  const suspicionLevel = trustScore >= 70 ? 'low' : trustScore >= 40 ? 'medium' : 'high';
  return { id: `${label}-${trustScore}-${Math.random()}`, label, platform: 'youtube', source: 't', trustScore, suspicionLevel, flags };
}

describe('eval metrics', () => {
  const preds = [p('bot', 10), p('bot', 30), p('bot', 80), p('human', 20), p('human', 90), p('human', 95)];

  it('computes confusion, precision, recall, F1 and human FPR', () => {
    const m = binaryMetrics(confusion(preds, (x) => x.suspicionLevel === 'high'));
    expect(m).toMatchObject({ tp: 2, fp: 1, fn: 1, tn: 2, n: 6 });
    expect(m.precision).toBeCloseTo(2 / 3);
    expect(m.recall).toBeCloseTo(2 / 3);
    expect(m.f1).toBeCloseTo(2 / 3);
    expect(m.humanFpr).toBeCloseTo(1 / 3);
  });

  it('returns null (not NaN) when a denominator is zero', () => {
    const m = binaryMetrics(confusion([p('human', 90)], (x) => x.suspicionLevel === 'high'));
    expect(m.precision).toBeNull();
    expect(m.recall).toBeNull();
    expect(m.humanFpr).toBe(0);
  });

  it('Wilson 95% intervals match reference values and stay inside [0, 1]', () => {
    const half = wilson(5, 10)!;
    expect(half.lo).toBeCloseTo(0.2366, 4);
    expect(half.hi).toBeCloseTo(0.7634, 4);
    // 0 of 102 humans flagged is "≤ 3.6%", not "0%".
    expect(wilson(0, 102)).toEqual({ lo: 0, hi: expect.closeTo(0.0363, 4) });
    expect(wilson(0, 951)!.hi).toBeCloseTo(0.00402, 5);
    expect(wilson(7, 7)).toEqual({ lo: expect.closeTo(0.6457, 4), hi: 1 });
    expect(wilson(0, 0)).toBeNull();
  });

  it('reports CIs and the rule-of-three bound alongside the point estimates', () => {
    const clean = binaryMetrics({ tp: 8, fp: 0, fn: 2, tn: 100 });
    expect(clean.humanFprCi).toEqual({ lo: 0, hi: expect.closeTo(0.037, 3) });
    expect(clean.humanFprRuleOfThree).toBeCloseTo(0.03);
    expect(clean.precisionCi!.hi).toBe(1);
    expect(clean.recallCi!.lo).toBeGreaterThan(0.4);
    // Rule of three only describes a zero.
    expect(binaryMetrics({ tp: 8, fp: 1, fn: 2, tn: 99 }).humanFprRuleOfThree).toBeNull();
  });

  it('ROC-AUC: perfect ranking = 1, ties = 0.5, missing class = null', () => {
    expect(rocAuc([p('bot', 10), p('human', 90)])).toBe(1);
    expect(rocAuc([p('bot', 50), p('human', 50)])).toBe(0.5);
    expect(rocAuc([p('bot', 10)])).toBeNull();
  });

  it('aggregates flag variants and ranks human-hitting flags first', () => {
    expect(flagKey('Excessive links (4)')).toBe('Excessive links');
    expect(flagKey('Spam phrase: "dm me"')).toBe('Spam phrase');
    expect(flagKey('Page: Reply swarm detected')).toBe('Reply swarm detected');

    const flags = computeMetrics([
      p('bot', 20, ['Spam phrase: "click here"']),
      p('human', 80, ['Spam phrase: "dm me"', 'Very short comment']),
      p('human', 95, ['Very short comment']),
    ]).flags;
    expect(flags[0]).toMatchObject({ flag: 'Very short comment', onHumans: 2, precision: 0 });
    expect(flags.find((f) => f.flag === 'Spam phrase')).toMatchObject({ onBots: 1, onHumans: 1, precision: 0.5 });
  });
});

describe('seed dataset regression', () => {
  it('no synthetic hard-negative human goes red ("Likely automated")', () => {
    const records = readFileSync('eval/datasets/seed-synthetic.jsonl', 'utf8')
      .split('\n')
      .filter((l) => l.trim() && !l.startsWith('//'))
      .map((l) => ({ ...JSON.parse(l), file: 'seed' }));
    const reds = predict(records).filter((x) => x.label === 'human' && x.suspicionLevel === 'high');
    expect(reds.map((x) => x.id)).toEqual([]);
  });
});

describe('account-in-thread and comment-level reporting', () => {
  it('does not count a benign fragment from a scam account as an account false positive', () => {
    const records = [
      {
        id: 'scam-fragment', file: 'account-units', pageId: 'thread-1', platform: 'youtube',
        username: '@split_pitch', content: 'Contact my mentor on Telegram @mentor_fx for crypto profits.',
        label: 'bot', source: 'synthetic-account-unit',
      },
      {
        id: 'benign-fragment', file: 'account-units', pageId: 'thread-1', platform: 'youtube',
        username: '@split_pitch', content: 'Thanks for watching the video.',
        label: 'human', source: 'synthetic-account-unit',
      },
    ] as Parameters<typeof predict>[0];
    const comments = predict(records);
    const accounts = collapseAccountPredictions(comments);

    expect(comments).toHaveLength(2);
    expect(comments.find((prediction) => prediction.label === 'human')?.suspicionLevel).not.toBe('low');
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({ label: 'bot', accountKey: expect.stringContaining('split_pitch') });
    expect(computeMetrics(accounts).thresholds[1]!.overall.fp).toBe(0);
    expect(computeMetrics(comments).thresholds[1]!.overall.fp).toBe(1);
  });
});

describe('snapshot → eval records', () => {
  it('produces unlabeled records grouped as one page, OP marked', () => {
    const snapshot = buildSnapshot({
      platform: 'reddit',
      url: 'https://www.reddit.com/r/x/comments/1/t/',
      primary: { username: 'op', content: 'post', platform: 'reddit', url: 'u' },
      comments: [{ username: 'a', content: 'hi', platform: 'reddit', url: 'u', timestamp: '2026-11-30T12:00:00Z' }],
      now: new Date('2026-11-30T12:00:00Z'),
    });
    const records = snapshotToRecords(snapshot, 'pg1');
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({ id: 'pg1#op', isOp: true, label: null, pageId: 'pg1', source: 'snapshot' });
    expect(records[1]).toMatchObject({ id: 'pg1#0', username: 'a', timestamp: '2026-11-30T12:00:00Z', label: null });
  });
});
