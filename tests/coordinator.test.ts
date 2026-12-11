import { describe, expect, it } from 'vitest';
import {
  applyCoordinatedFlags,
  detectCoordinatedBehavior,
  enrichWithCoordination,
  parseTimestamp,
  SIGNAL_FLAGS,
} from '../src/core/coordinator';
import { runDetection } from '../src/core/engine';
import { coordinatePage, scoreComments } from '../src/core/page';
import { normalizeUsername } from '../src/core/normalize';
import type { DetectionResult, ExtractedData } from '../src/types';

function c(
  username: string,
  content: string,
  timestamp?: string,
  platform = 'youtube',
): ExtractedData {
  return { username, content, timestamp, platform, url: 'https://example.test/' };
}

/** ISO timestamp `secondsAfter` seconds after a fixed base. */
function iso(secondsAfter: number): string {
  return new Date(Date.UTC(2026, 10, 30, 12, 0, 0) + secondsAfter * 1000)
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z');
}

/** Distinct, unremarkable comments so duplicate detection stays quiet. */
const DISTINCT = [
  'The lighting in the second half looked fantastic on my monitor.',
  'Anyone know which camera lens was used for the drone shots?',
  'I came here after the podcast episode, glad I did.',
  'That bridge section at four minutes gave me chills honestly.',
  'Would love a follow-up covering the budget breakdown.',
  'My dad used to fix these engines, brings back memories.',
  'The editing pace felt slower than your older uploads.',
  'Subtitles in Portuguese would help my family watch this.',
];

/**
 * Paraphrased promo template: pairwise word-set similarity ~0.6–0.75, i.e.
 * "similar content" for timing-backed signals without being a 3-account
 * near-duplicate cluster on its own.
 */
const SIMILAR = [
  'Grab the free airdrop tokens today before the snapshot closes tonight',
  'Grab the free airdrop tokens now before the snapshot closes soon',
  'Claim the free airdrop tokens today before the snapshot ends tonight',
  'Grab your free airdrop tokens today before the snapshot closes forever',
  'Grab the free airdrop coins today before this snapshot closes tonight',
];

describe('relative timestamps cannot form reply swarms', () => {
  it('parses precision: relative labels are coarse buckets', () => {
    expect(parseTimestamp('3 hours ago')?.precisionMs).toBe(3_600_000);
    expect(parseTimestamp('2 weeks ago')?.precisionMs).toBe(604_800_000);
    expect(parseTimestamp('5 seconds ago')?.precisionMs).toBe(1_000);
    expect(parseTimestamp('2026-11-30T12:00:05Z')?.precisionMs).toBe(1_000);
    expect(parseTimestamp('2026-11-30T12:00Z')?.precisionMs).toBe(60_000);
    expect(parseTimestamp('2026-11-30')?.precisionMs).toBe(86_400_000);
  });

  it('rejects free-text dates instead of guessing (old: "Nov 3" → 2001)', () => {
    expect(parseTimestamp('Nov 3')).toBeNull();
    expect(parseTimestamp('Nov 3 @ 4:12pm')).toBeNull();
    expect(parseTimestamp('')).toBeNull();
  });

  it('8 YouTube comments from 8 users all "3 hours ago" are NOT a swarm', () => {
    const batch = DISTINCT.map((text, i) => c(`viewer${'abcdefgh'[i]}`, text, '3 hours ago'));
    const result = detectCoordinatedBehavior(batch, 'youtube');
    expect(result.flags).not.toContain(SIGNAL_FLAGS.swarm);
    expect(result.involvedUsernames).toEqual([]);
  });

  it('relative seconds/minutes keep fine precision; "Nov 3" stays rejected', () => {
    expect(parseTimestamp('30 seconds ago')?.precisionMs).toBe(1_000);
    expect(parseTimestamp('1 minute ago')?.precisionMs).toBe(60_000);
    expect(parseTimestamp('2 minutes ago')?.precisionMs).toBe(60_000);
    expect(parseTimestamp('Nov 3')).toBeNull();
  });

  it('live YouTube swarm: similar comments at "1 minute ago" ARE a swarm; distinct ones or "3 hours ago" are not', () => {
    const at = (texts: string[], label: string) =>
      texts.slice(0, 4).map((text, i) => c(`viewer${'abcd'[i]}`, text, label));
    expect(detectCoordinatedBehavior(at(SIMILAR, '1 minute ago'), 'youtube').flags).toContain(
      SIGNAL_FLAGS.swarm,
    );
    // Timing alone (busy live chat with unrelated comments) is not a swarm.
    expect(detectCoordinatedBehavior(at(DISTINCT, '1 minute ago'), 'youtube').flags).not.toContain(
      SIGNAL_FLAGS.swarm,
    );
    expect(detectCoordinatedBehavior(at(SIMILAR, '3 hours ago'), 'youtube').flags).not.toContain(
      SIGNAL_FLAGS.swarm,
    );
  });

  it('live YouTube burst: 3 similar comments at 1–3 minutes ago IS a burst; at hours ago is not', () => {
    const user = (labels: string[]) => [
      ...labels.map((l, i) => c('rapid', SIMILAR[i]!, l)),
      c('bystander', DISTINCT[5]!, '1 day ago'),
    ];
    const live = detectCoordinatedBehavior(
      user(['1 minute ago', '2 minutes ago', '3 minutes ago']),
      'youtube',
    );
    expect(live.userEvidence['rapid']?.signals).toContain('burst');
    const coarse = detectCoordinatedBehavior(
      user(['3 hours ago', '3 hours ago', '3 hours ago']),
      'youtube',
    );
    expect(coarse.userEvidence['rapid']).toBeUndefined();
  });

  it('positive control: similar comments with precise timestamps within 60 s ARE a swarm', () => {
    const batch = SIMILAR.slice(0, 5).map((text, i) =>
      c(`user_${'abcde'[i]}`, text, iso(i * 10), 'reddit'),
    );
    const result = detectCoordinatedBehavior(batch, 'reddit');
    expect(result.flags).toContain(SIGNAL_FLAGS.swarm);
    expect(Object.keys(result.userEvidence)).toHaveLength(5);
  });

  it('timing alone is never a swarm: 5 distinct comments within 60 s', () => {
    const batch = DISTINCT.slice(0, 5).map((text, i) =>
      c(`user_${'abcde'[i]}`, text, iso(i * 10), 'reddit'),
    );
    expect(detectCoordinatedBehavior(batch, 'reddit').involvedUsernames).toEqual([]);
  });
});

describe('burst requires evidence and exempts the OP', () => {
  const opReplies = [
    'Thanks! The lens was a 24mm prime, nothing fancy.',
    'Good question, the budget was mostly travel costs honestly.',
    'Portuguese subtitles are coming next week, working on it.',
    'Glad you liked the bridge section, it took ages to edit.',
  ];

  it('OP replying 4 times in their own thread (precise, rapid) is not a burst', () => {
    const batch = [
      ...DISTINCT.slice(0, 4).map((t, i) => c(`fan${'abcd'[i]}`, t, iso(i * 600), 'reddit')),
      ...opReplies.map((t, i) => c('u/thread_op', t, iso(3000 + i * 40), 'reddit')),
    ];
    const result = detectCoordinatedBehavior(batch, 'reddit', {
      opUsernames: ['thread_op'],
    });
    expect(result.flags).not.toContain(SIGNAL_FLAGS.burst);
    expect(result.userEvidence['thread_op']).toBeUndefined();
  });

  it('commenting 3+ times with no time density or templating is not a burst', () => {
    // A normal back-and-forth: same user, distinct replies, hours apart.
    const batch = [
      c('debater', DISTINCT[0]!, '5 hours ago'),
      c('debater', DISTINCT[1]!, '3 hours ago'),
      c('debater', DISTINCT[2]!, '1 hour ago'),
      c('other', DISTINCT[3]!, '2 hours ago'),
    ];
    const result = detectCoordinatedBehavior(batch, 'youtube');
    expect(result.flags).not.toContain(SIGNAL_FLAGS.burst);
  });

  it('positive control: non-OP posting 3 similar comments within 2 minutes IS a burst', () => {
    const batch = [
      c('spammer', SIMILAR[0]!, iso(0), 'twitter'),
      c('spammer', SIMILAR[1]!, iso(50), 'twitter'),
      c('spammer', SIMILAR[2]!, iso(110), 'twitter'),
      c('bystander', DISTINCT[3]!, iso(4000), 'twitter'),
    ];
    const result = detectCoordinatedBehavior(batch, 'twitter', {
      opUsernames: ['someone_else'],
    });
    expect(result.userEvidence['spammer']?.signals).toContain('burst');
    expect(result.userEvidence['bystander']).toBeUndefined();
  });

  it('timing alone is never a burst: 3 distinct comments within 2 minutes', () => {
    const batch = [
      c('fast_typer', DISTINCT[0]!, iso(0), 'twitter'),
      c('fast_typer', DISTINCT[1]!, iso(50), 'twitter'),
      c('fast_typer', DISTINCT[2]!, iso(110), 'twitter'),
      c('bystander', DISTINCT[3]!, iso(4000), 'twitter'),
    ];
    expect(detectCoordinatedBehavior(batch, 'twitter').involvedUsernames).toEqual([]);
  });

  it('positive control: 3 templated comments from one account IS a burst (no timestamps)', () => {
    const promo = 'Check out my channel for free crypto giveaway tips today';
    const batch = [
      c('promo_acct', promo),
      c('promo_acct', `${promo}!!`),
      c('promo_acct', `${promo} now`),
      c('bystander', DISTINCT[0]!),
    ];
    const result = detectCoordinatedBehavior(batch, 'youtube');
    expect(result.userEvidence['promo_acct']?.signals).toContain('burst');
  });
});

describe('strict cross-account reply-chain handoff', () => {
  const inThread = (username: string, content: string, parentId?: string): ExtractedData => ({
    ...c(username, content),
    commentId: username,
    threadId: 'root-comment',
    ...(parentId ? { parentId } : {}),
  });

  it('boosts only the three semantic-role contributors, never innocent replies', () => {
    const batch = [
      inThread('profit_pitcher', 'My $500 investment grew to $9,000 in only three weeks.'),
      inThread('mentor_voucher', 'I recommend this expert mentor, she is completely legit.', 'root-comment'),
      inThread('contact_handoff', 'Contact her on Telegram @mentor_fx for the details.', 'root-comment'),
      inThread('curious_viewer', 'How did you calculate those returns?', 'root-comment'),
      inThread('reacting_viewer', 'Interesting discussion, but I would be cautious.', 'root-comment'),
    ];

    const map = scoreComments(batch);
    coordinatePage(map, batch, 'youtube');
    for (const user of ['profit_pitcher', 'mentor_voucher', 'contact_handoff']) {
      const result = map.get(normalizeUsername(user))!;
      expect(result.flags, user).toContain(SIGNAL_FLAGS.vouchChain);
      expect(result.trustScore, user).toBeLessThanOrEqual(65);
    }
    for (const user of ['curious_viewer', 'reacting_viewer']) {
      const result = map.get(normalizeUsername(user))!;
      expect(result.flags, user).not.toContain(SIGNAL_FLAGS.vouchChain);
      expect(result.coordinated, user).toBe(false);
    }
  });

  it('requires all three roles on three distinct accounts in the same thread', () => {
    const missingContact = [
      inThread('profit_pitcher', 'My $500 investment grew to $9,000 in only three weeks.'),
      inThread('mentor_voucher', 'I recommend this expert mentor, she is completely legit.', 'root-comment'),
      inThread('ordinary_reply', 'I prefer index funds and a long time horizon.', 'root-comment'),
    ];
    expect(detectCoordinatedBehavior(missingContact).flags).not.toContain(SIGNAL_FLAGS.vouchChain);

    const oneAccountSuppliesTwo = [
      inThread('profit_and_vouch', 'Mrs Elena is legit and grew my $500 to $9,000 in three weeks.'),
      inThread('contact_handoff', 'Contact her on Telegram @mentor_fx for the details.', 'root-comment'),
      inThread('ordinary_reply', 'How did you calculate those returns?', 'root-comment'),
    ];
    expect(detectCoordinatedBehavior(oneAccountSuppliesTwo).flags).not.toContain(SIGNAL_FLAGS.vouchChain);
  });
});

describe('coordination penalties are per user, not page-global', () => {
  const promo = 'Visit my profile for the best investment signals in town';

  /** Mixed page: a high-confidence burster, a duplicate pair, a username cluster, and innocents. */
  function mixedPage(): ExtractedData[] {
    return [
      // High-confidence: burst (3 similar comments inside 2 minutes)
      c('burster', SIMILAR[0]!, iso(0), 'reddit'),
      c('burster', SIMILAR[1]!, iso(40), 'reddit'),
      c('burster', SIMILAR[2]!, iso(90), 'reddit'),
      // Medium: near-identical comments from three different accounts
      // (promo_c is appended at the end to keep the indices below stable)
      c('promo_a', promo, iso(2000), 'reddit'),
      c('promo_b', `${promo}!`, iso(5000), 'reddit'),
      // Low: username clustering (sam1/sam2/sam3), otherwise ordinary
      c('sam1', DISTINCT[3]!, iso(8000), 'reddit'),
      c('sam2', DISTINCT[4]!, iso(11000), 'reddit'),
      c('sam3', DISTINCT[5]!, iso(14000), 'reddit'),
      // Innocent bystanders
      c('alice', DISTINCT[6]!, iso(17000), 'reddit'),
      c('bob', DISTINCT[7]!, iso(20000), 'reddit'),
      c('promo_c', `${promo}.`, iso(23000), 'reddit'),
    ];
  }

  function scoredMap(batch: ExtractedData[]): Map<string, DetectionResult> {
    const map = new Map<string, DetectionResult>();
    for (const d of batch) {
      if (!map.has(d.username!)) map.set(d.username!, runDetection(d));
    }
    return map;
  }

  it('page-level confidence is high, but each user carries only their own signals', () => {
    const result = detectCoordinatedBehavior(mixedPage(), 'reddit');
    expect(result.confidence).toBe('high');
    expect(result.userEvidence['burster']).toMatchObject({ signals: ['burst'], confidence: 'high', penalty: 25 });
    expect(result.userEvidence['promo_a']).toMatchObject({ signals: ['duplicate'], confidence: 'medium', penalty: 15 });
    expect(result.userEvidence['sam2']).toMatchObject({ signals: ['usernameCluster'], confidence: 'low', penalty: 8 });
    expect(result.userEvidence['alice']).toBeUndefined();
    expect(result.userEvidence['bob']).toBeUndefined();
  });

  it('applies each user’s own penalty and flags; innocents are untouched', () => {
    const batch = mixedPage();
    const map = scoredMap(batch);
    const before = new Map([...map].map(([k, v]) => [k, v.trustScore]));
    applyCoordinatedFlags(map, detectCoordinatedBehavior(batch, 'reddit'));

    const drop = (u: string) => before.get(u)! - map.get(u)!.trustScore;
    expect(drop('burster')).toBe(25);
    expect(drop('promo_a')).toBe(15);
    expect(drop('promo_b')).toBe(15);
    // Old behavior: the page's 'high' confidence gave the sam* accounts −25.
    expect(drop('sam1')).toBe(8);
    expect(drop('alice')).toBe(0);
    expect(drop('bob')).toBe(0);

    expect(map.get('sam1')!.flags).toContain(SIGNAL_FLAGS.usernameCluster);
    expect(map.get('sam1')!.flags).not.toContain(SIGNAL_FLAGS.burst);
    expect(map.get('sam1')!.recommendation).toMatch(/low confidence/);
    expect(map.get('alice')!.coordinated).toBeFalsy();
    expect(map.get('alice')!.flags).toEqual([]);
  });

  it('multiple independent signals on one user stack (capped) and raise confidence', () => {
    const batch = [
      c('bot7', promo, iso(0), 'reddit'),
      c('bot8', `${promo}!`, iso(20), 'reddit'),
      c('bot9', `${promo}.`, iso(40), 'reddit'),
      c('carol', DISTINCT[0]!, iso(5000), 'reddit'),
    ];
    const ue = detectCoordinatedBehavior(batch, 'reddit').userEvidence['bot8']!;
    expect(ue.signals.sort()).toEqual(['duplicate', 'usernameCluster']);
    expect(ue.confidence).toBe('high'); // medium + corroboration
    expect(ue.penalty).toBe(35); // min(35, max(15, 8) + 20)
  });

  it('page with signals but an uninvolved subject: no score change, "Page:" context only', () => {
    const batch = mixedPage();
    const subject = runDetection(c('channel_owner', '', undefined, 'reddit'));
    const enriched = enrichWithCoordination(subject, detectCoordinatedBehavior(batch, 'reddit'));
    expect(enriched.trustScore).toBe(subject.trustScore);
    expect(enriched.flags.every((f) => f.startsWith('Page: '))).toBe(true);
  });

  it('runDetection(data, batch) uses the same per-user rule', () => {
    const batch = mixedPage();
    const alone = runDetection(batch[8]!); // alice
    const withBatch = runDetection(batch[8]!, batch);
    expect(withBatch.trustScore).toBe(alone.trustScore);
    const sam = runDetection(batch[5]!, batch);
    expect(runDetection(batch[5]!).trustScore - sam.trustScore).toBe(8);
  });
});

describe('duplicate detection needs real templates across 3+ accounts', () => {
  const template = 'Huge thanks to this channel, I made my first profit using the signals from the bio';

  it('short popular phrases ("this aged well") are never duplicate OR swarm evidence', () => {
    const batch = ['amy', 'ben', 'cal', 'dee', 'eve'].map((u) => c(u, 'This aged well.', '2 days ago'));
    const result = detectCoordinatedBehavior(batch, 'youtube');
    expect(result.flags).toEqual([]);
    expect(result.involvedUsernames).toEqual([]);
  });

  it('positive control: 5 adjacent long templated comments still form a DOM-order swarm', () => {
    const batch = ['amy', 'ben', 'cal', 'dee', 'eve'].map((u, i) =>
      c(u, `${template} ${['today', 'tonight', 'friends', 'guys', 'all'][i]}`),
    );
    expect(detectCoordinatedBehavior(batch, 'youtube').flags).toContain(SIGNAL_FLAGS.swarm);
  });

  it('a long copy shared by only TWO accounts is not flagged', () => {
    const batch = [c('amy', template), c('ben', `${template}!`), c('cal', DISTINCT[0]!)];
    expect(detectCoordinatedBehavior(batch, 'youtube').flags).not.toContain(SIGNAL_FLAGS.duplicate);
  });

  it('flags a template across 3 accounts despite punctuation/case/stylized text', () => {
    const batch = [
      c('amy', template),
      c('ben', template.toUpperCase().replace(/,/g, '!!!')),
      c('cal', `"${template}" 🙏`),
      c('dee', DISTINCT[0]!),
    ];
    const result = detectCoordinatedBehavior(batch, 'youtube');
    expect(Object.keys(result.userEvidence).sort()).toEqual(['amy', 'ben', 'cal']);
    expect(result.userEvidence['amy']?.signals).toEqual(['duplicate']);
  });

  it('one account posting the template 3 times is not a 3-account cluster', () => {
    const batch = [c('amy', template), c('amy', `${template}!`), c('amy', `${template}.`), c('ben', template)];
    const result = detectCoordinatedBehavior(batch, 'youtube');
    expect(result.userEvidence['ben']).toBeUndefined();
    // …but amy's self-templating is still caught as a burst.
    expect(result.userEvidence['amy']?.signals).toEqual(['burst']);
  });

  it('chains near-duplicates (A≈B≈C) into one cluster', () => {
    const base = 'Visit my profile for the best investment signals in town today friends';
    const batch = [
      c('amy', base),
      c('ben', base.replace('today', 'tonight')),
      c('cal', base.replace('today', 'tonight').replace('friends', 'everyone')),
    ];
    expect(Object.keys(detectCoordinatedBehavior(batch, 'youtube').userEvidence).sort()).toEqual([
      'amy',
      'ben',
      'cal',
    ]);
  });
});
