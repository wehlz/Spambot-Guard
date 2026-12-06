/**
 * Creator impersonation: accounts named like the page author in the author's
 * own thread. Positives must flag; brand sub-accounts, fans and the creator's
 * own accounts must stay clean.
 */
import { describe, expect, it } from 'vitest';
import {
  creatorFrom,
  detectImpersonation,
  handleFromProfileLink,
  IMPERSONATION_FLAG,
  LOOKALIKE_SCAM_FLAG,
  runDetection,
  scoreComments,
} from '../src/core';
import type { DetectionResult, ExtractedData } from '../src/types';

function creatorPage(name: string, profileLink: string, platform = 'youtube'): DetectionResult {
  return runDetection({ username: name, content: null, platform, url: 'https://example.test/', profileLink });
}
const mrbeast = () => creatorPage('MrBeast', 'https://www.youtube.com/@MrBeast6000');

function scoreOne(primary: DetectionResult, username: string, content: string, platform = 'youtube'): DetectionResult {
  const c: ExtractedData = { username, content, platform, url: 'https://example.test/' };
  const map = scoreComments([c], primary);
  return map.get(username.replace(/^@/, '').toLowerCase())!;
}

describe('creator identifiers', () => {
  it('reads handles from YouTube, X and Reddit profile links', () => {
    expect(handleFromProfileLink('https://www.youtube.com/@MrBeast6000')).toBe('MrBeast6000');
    expect(handleFromProfileLink('https://x.com/Xbox')).toBe('Xbox');
    expect(handleFromProfileLink('https://www.reddit.com/user/spez/')).toBe('spez');
    expect(handleFromProfileLink(undefined)).toBe('');
  });
});

describe('positives', () => {
  it('@MrBeast.Giveaway with perfectly clean text is flagged (high-risk role word)', () => {
    const r = scoreOne(mrbeast(), '@MrBeast.Giveaway', 'Thanks for watching everyone, love you all!');
    expect(r.flags).toContain(IMPERSONATION_FLAG);
    expect(r.trustScore).toBeLessThan(70);
  });

  it('@MrBeast_Support + "Congratulations, check your inbox 🎁" is flagged (ambiguous word + cue)', () => {
    const r = scoreOne(mrbeast(), '@MrBeast_Support', 'Congratulations, check your inbox 🎁');
    expect(r.flags).toContain(IMPERSONATION_FLAG);
    expect(r.trustScore).toBeLessThan(70);
  });

  it('digit/lookalike tricks in the handle still match (@MrBea5t_Prize)', () => {
    expect(scoreOne(mrbeast(), '@MrBea5t_Prize', 'hi').flags).toContain(IMPERSONATION_FLAG);
  });

  it('other lookalike handle + an existing scam signal adds the corroborating flag', () => {
    const r = scoreOne(mrbeast(), '@mrbeast_fanpage', 'Message me on Telegram @beastdrops_vip to claim');
    expect(r.flags).toContain(LOOKALIKE_SCAM_FLAG);
    const alone = runDetection({ username: '@mrbeast_fanpage', content: 'Message me on Telegram @beastdrops_vip to claim', platform: 'youtube', url: 'x' });
    expect(alone.trustScore - r.trustScore).toBe(25);
  });
});

describe('hard negatives stay clean', () => {
  const clean = (r: DetectionResult) => {
    expect(r.flags).not.toContain(IMPERSONATION_FLAG);
    expect(r.flags).not.toContain(LOOKALIKE_SCAM_FLAG);
  };

  it('fan accounts: mrbeastfan, MrBeastClips', () => {
    clean(scoreOne(mrbeast(), 'mrbeastfan', 'Love this video, best one yet'));
    clean(scoreOne(mrbeast(), '@MrBeastClips', 'This part was insane 😂'));
  });

  it('@XboxSupport replying normally on an @Xbox thread', () => {
    const xbox = creatorPage('Xbox', 'https://x.com/Xbox', 'twitter');
    clean(scoreOne(xbox, '@XboxSupport', 'Sorry about that! Try a full restart and let us know if it persists.', 'twitter'));
  });

  it('@DiscordSupport (5+ char brand) replying normally: ambiguous role word, no cue → silent', () => {
    const discord = creatorPage('Discord', 'https://x.com/discord', 'twitter');
    clean(scoreOne(discord, '@DiscordSupport', 'Try clearing the cache and restarting the app. Still stuck? Open a ticket on our site.', 'twitter'));
    clean(scoreOne(discord, '@DiscordTeam', 'The update is rolling out to everyone today.', 'twitter'));
  });

  it('short creator name: "Ali" never matches "alice", even with a role word', () => {
    const ali = creatorPage('Ali', 'https://www.youtube.com/@Ali');
    clean(scoreOne(ali, '@alice', 'Great recipe!'));
    clean(scoreOne(ali, '@alice_giveaway', 'Great recipe!'));
  });

  it("the creator's own accounts (display name or handle) are never flagged", () => {
    clean(scoreOne(mrbeast(), '@MrBeast', 'Giveaway winners announced next week!'));
    clean(scoreOne(mrbeast(), '@MrBeast6000', 'Congratulations to the winner, check your inbox 🎁'));
  });

  it('role words that are part of the creator name do not count ("CryptoDaily" fans)', () => {
    const cd = creatorPage('CryptoDaily', 'https://www.youtube.com/@CryptoDaily');
    clean(scoreOne(cd, '@cryptodailyfan', 'Great breakdown of the ETF news'));
  });

  it('no page author → no impersonation checks at all', () => {
    const map = scoreComments([{ username: '@MrBeast.Giveaway', content: 'hi', platform: 'youtube', url: 'x' }], null);
    expect(map.get('mrbeast.giveaway')!.flags).not.toContain(IMPERSONATION_FLAG);
    expect(creatorFrom(null)).toBeNull();
  });

  it('detectImpersonation is null for unrelated handles', () => {
    expect(detectImpersonation(creatorFrom(mrbeast())!, '@gardening_gwen', 'Telegram me to claim')).toBeNull();
  });
});
