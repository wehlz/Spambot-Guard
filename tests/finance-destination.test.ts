/**
 * Destination-bearing finance/crypto rule: a real off-platform destination,
 * a finance/crypto cue, and an account/support action or 2+ distinct sites.
 * Its marginal effect is a yellow floor (trust ≤ 40) that never creates red.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  coordinatePage,
  FINANCE_DESTINATION_FLAG,
  normalizeUsername,
  runDetection,
  scoreComments,
} from '../src/core';
import { scoreHeuristics } from '../src/core/scorer';
import type { DetectionResult, ExtractedData } from '../src/types';

const URL = 'https://www.youtube.com/watch?v=abc123';
const comment = (username: string, content: string, links: string[] = [], extra: Partial<ExtractedData> = {}): ExtractedData => ({
  username,
  content,
  platform: 'youtube',
  url: URL,
  ...(links.length > 0 ? { links: links.map((href, index) => ({ text: `link ${index + 1}`, href })) } : {}),
  ...extra,
});
const fires = (result: Pick<DetectionResult, 'flags'>) => result.flags.some((flag) => flag.startsWith(FINANCE_DESTINATION_FLAG));

afterEach(() => {
  vi.doUnmock('../src/core/heuristics');
  vi.resetModules();
});

describe('finance/crypto destination rule: positives', () => {
  it('destination + finance + account-support pitch → yellow at 40, anchor counted as a link', () => {
    const r = runDetection(comment(
      'ordinary_person',
      'Crypto wallet locked? Contact our support team to recover your account.',
      ['https://wallet-assist.com/start'],
    ));
    expect(fires(r)).toBe(true);
    expect(r.trustScore).toBe(40);
    expect(r.suspicionLevel).toBe('medium');
    expect(r.checkSummary?.links).toBe(1);
  });

  it('multi-destination finance/crypto question pitch fires; destinations alone never do', () => {
    const pitch = runDetection(comment(
      'ordinary_person',
      'Which crypto exchange is better for beginners, https://coinbridge-x.com or https://tradepeak.net ?',
    ));
    expect(fires(pitch)).toBe(true);
    expect(pitch.trustScore).toBe(40);
    expect(pitch.checkSummary?.links).toBe(2);

    const linksOnly = runDetection(comment('ordinary_person', 'Project mirrors: https://coinbridge-x.com and https://tradepeak.net'));
    expect(fires(linksOnly)).toBe(false);
    expect(linksOnly.trustScore).toBe(100);
  });

  it('counts distinct registrable sites: redirect wrappers, the platform itself and repeats count once', () => {
    const one = runDetection(comment(
      'ordinary_person',
      'My crypto portfolio tracker is https://app.coinbridge-x.com/me and https://coinbridge-x.com/help',
      [
        'https://www.youtube.com/redirect?q=https%3A%2F%2Fcoinbridge-x.com%2Fjoin',
        'https://youtu.be/abc123',
        'https://www.youtube.com/@ordinary_person',
      ],
    ));
    expect(fires(one)).toBe(false);
    expect(one.checkSummary?.links).toBe(2);

    const two = runDetection(comment(
      'ordinary_person',
      'My crypto portfolio tracker',
      ['https://www.youtube.com/redirect?q=https%3A%2F%2Fcoinbridge-x.com%2Fjoin', 'https://tradepeak.net/start'],
    ));
    expect(fires(two)).toBe(true);
    expect(two.checkSummary?.links).toBe(2);
  });
});

describe('finance/crypto destination rule: self-reply monologues', () => {
  const thread = (username: string, parts: Array<[string, string[]?]>) =>
    parts.map(([content, links], index) =>
      comment(username, content, links ?? [], {
        commentId: `c${index + 1}`,
        threadId: 'c1',
        ...(index > 0 ? { parentId: 'c1' } : {}),
      }));

  it('finance in one reply + support link in another fires for the account', () => {
    const page = thread('monologue_user', [
      ['Anyone else stuck with a frozen crypto wallet?'],
      ['Contact our support team, they will recover your account'],
      ['Start here', ['https://wallet-assist.com/start']],
    ]);
    for (const part of page) expect(fires(runDetection(part))).toBe(false);
    const result = scoreComments(page).get('monologue_user')!;
    expect(fires(result)).toBe(true);
    expect(result.trustScore).toBe(40);
    expect(result.checkSummary?.links).toBe(1);
  });

  it('a benign multi-reply finance thread with one link stays green', () => {
    const page = [
      ...thread('long_time_saver', [
        ['Been investing in index funds for ten years, my portfolio notes below'],
        ['Update: rebalanced once this year, nothing fancy'],
        ['The chart I used', ['https://chartbook-notes.com/2026']],
      ]),
      comment('friend_reply', '@long_time_saver nice, thanks for sharing', [], { commentId: 'c4', parentId: 'c1', threadId: 'c1' }),
    ];
    const result = scoreComments(page).get('long_time_saver')!;
    expect(fires(result)).toBe(false);
    expect(result.trustScore).toBe(100);
  });
});

describe('finance/crypto destination rule: benign references stay green', () => {
  it.each([
    ['official IRS help page', 'The IRS explains crypto tax on deposits and withdrawals, contact the official support if unsure', ['https://www.irs.gov/filing/digital-assets']],
    ['SEC investor alert', 'SEC investor alert on verify your account crypto schemes: https://www.sec.gov/investor/alerts and https://www.investor.gov/', []],
    ['news coverage', 'Reuters and the BBC covered the crypto exchange collapse https://www.reuters.com/markets and https://www.bbc.co.uk/news', []],
    ['bank help page', 'Chase banking customer service can help, see their help page', ['https://www.chase.com/digital/customer-service']],
    ['scam warning', 'Beware: these fake crypto support links are phishing, https://coin-helpdesk.com and https://ledger-assist.net', []],
    ['negated action', "Don't ever message random crypto support desks like https://coin-helpdesk.com or https://ledger-assist.net", []],
    ['reference list', 'For reference, compare crypto broker fee schedules: https://brokerfees-a.com and https://brokerfees-b.net', []],
    ['everyday money words', 'Contact customer service for a refund on the payment, https://shop-example.com and https://parcel-example.net', []],
  ])('%s', (_name, text, links) => {
    const r = runDetection(comment('ordinary_person', text, links));
    expect(fires(r)).toBe(false);
    expect(r.suspicionLevel).toBe('low');
  });
});

describe('finance/crypto destination rule: true marginal yellow cap', () => {
  const FLAG = `${FINANCE_DESTINATION_FLAG} (1 destination)`;

  it('scorer: with the rule, trust = min(trust without it, 40); red iff red without it', () => {
    const bases = [[], ['Very short comment'], ['Spam phrase: "offer"'], ['Contact handoff (off-platform messaging)'], ['Payout shill', 'Reply swarm detected']];
    for (const flags of bases) {
      for (let score = 0; score <= 100; score += 5) {
        const without = scoreHeuristics({ score, flags });
        const withRule = scoreHeuristics({ score, flags: [...flags, FLAG] });
        expect(withRule.trustScore).toBe(Math.min(without.trustScore, 40));
        expect(withRule.suspicionLevel === 'high').toBe(without.suspicionLevel === 'high');
        expect(withRule.independentTrust).toBe(without.trustScore);
      }
    }
  });

  /** Whole page pipeline (impersonation, worst-comment pick, coordination), optionally with the rule removed. */
  async function scorePage(page: ExtractedData[], removeRule: boolean): Promise<Map<string, DetectionResult>> {
    vi.resetModules();
    if (removeRule) {
      vi.doMock('../src/core/heuristics', async (importOriginal) => {
        const actual = await importOriginal<typeof import('../src/core/heuristics')>();
        return {
          ...actual,
          analyzeHeuristics: (data: ExtractedData) => {
            const r = actual.analyzeHeuristics(data);
            return { ...r, flags: r.flags.filter((flag) => !flag.startsWith(actual.FINANCE_DESTINATION_FLAG)) };
          },
        };
      });
    } else {
      vi.doUnmock('../src/core/heuristics');
    }
    const core = await import('../src/core');
    const map = core.scoreComments(page, null);
    core.coordinatePage(map, page, 'youtube', null);
    return map;
  }

  const handoff = 'Message me on telegram @coinfixer_help for the crypto steps';
  const pitch = 'Crypto wallet locked? Contact our support team to recover your account.';
  const pages: Record<string, ExtractedData[]> = {
    // Independent red (handoff + coordination) on a different comment than the rule.
    redElsewhere: [
      comment('mixed_account', pitch, ['https://wallet-assist.com/start'], { timestamp: '2026-12-11T10:00:00Z' }),
      comment('mixed_account', handoff, [], { timestamp: '2026-12-11T10:01:00Z' }),
      comment('ring_two', handoff, [], { timestamp: '2026-12-11T10:01:10Z' }),
      comment('ring_three', handoff, [], { timestamp: '2026-12-11T10:01:20Z' }),
      comment('bystander', 'Great video, the editing keeps getting better', [], { timestamp: '2026-12-11T10:02:00Z' }),
    ],
    // The rule plus coordination, with no independent red evidence.
    coordinatedPitch: [
      comment('pitch_one', pitch, ['https://wallet-assist.com/start'], { timestamp: '2026-12-11T10:00:00Z' }),
      comment('pitch_two', pitch, ['https://wallet-assist.com/start'], { timestamp: '2026-12-11T10:00:10Z' }),
      comment('pitch_three', pitch, ['https://wallet-assist.com/start'], { timestamp: '2026-12-11T10:00:20Z' }),
      comment('bystander', 'Great video, the editing keeps getting better', [], { timestamp: '2026-12-11T10:02:00Z' }),
    ],
    // Red-eligible evidence and the rule in the same comment.
    sameComment: [
      comment('combo_account', `${handoff}. ${pitch}`, ['https://wallet-assist.com/start']),
      comment('bystander', 'Great video, the editing keeps getting better'),
      comment('another_viewer', 'Watched this twice, really clear explanation'),
    ],
  };

  it.each(Object.keys(pages))('page pipeline (%s): removing only this rule never changes red', async (name) => {
    const page = pages[name]!;
    const withRule = await scorePage(page, false);
    const withoutRule = await scorePage(page, true);
    expect([...withRule.keys()].sort()).toEqual([...withoutRule.keys()].sort());
    for (const [account, result] of withRule) {
      const baseline = withoutRule.get(account)!;
      expect(fires(baseline)).toBe(false);
      expect(result.suspicionLevel === 'high').toBe(baseline.suspicionLevel === 'high');
      expect(result.trustScore).toBe(fires(result) ? Math.min(baseline.trustScore, 40) : baseline.trustScore);
    }
  });

  it('the page scenarios exercise red, coordination and the floor (not vacuous)', async () => {
    const red = await scorePage(pages.redElsewhere!, false);
    const mixed = red.get('mixed_account')!;
    expect(mixed.suspicionLevel).toBe('high');
    expect(mixed.coordinated).toBe(true);
    expect(fires(mixed)).toBe(true);

    const coordinated = (await scorePage(pages.coordinatedPitch!, false)).get('pitch_one')!;
    expect(coordinated.coordinated).toBe(true);
    expect(fires(coordinated)).toBe(true);
    expect(coordinated.trustScore).toBe(40);
  });
});

it('the single-comment API agrees with the page pipeline', () => {
  const data = comment('ordinary_person', 'Crypto wallet locked? Contact our support team to recover your account.', ['https://wallet-assist.com/start']);
  const map = scoreComments([data]);
  coordinatePage(map, [data], 'youtube', null);
  expect(map.get(normalizeUsername('ordinary_person'))!.trustScore).toBe(runDetection(data).trustScore);
});
