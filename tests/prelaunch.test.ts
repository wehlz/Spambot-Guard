/**
 * Pre-launch regression suite: realistic 2026 comment sections.
 * "green" = trust ≥ 70, "red" = trust < 40 (the badge thresholds).
 */
import { describe, expect, it } from 'vitest';
import {
  analyzeScam,
  coordinatePage,
  deobfuscate,
  normalizeText,
  runDetection,
  scoreComments,
  SIGNAL_FLAGS,
} from '../src/core';
import type { DetectionResult, ExtractedData } from '../src/types';

function c(
  username: string,
  content: string,
  extra: Partial<ExtractedData> = {},
): ExtractedData {
  return { username, content, platform: 'youtube', url: 'https://example.test/', ...extra };
}

const iso = (s: number) =>
  new Date(Date.UTC(2026, 10, 30, 12, 0, 0) + s * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');

/** Full page pipeline, exactly as the content script runs it. */
function scorePage(batch: ExtractedData[], platform: string, primary?: DetectionResult | null) {
  const map = scoreComments(batch, primary);
  coordinatePage(map, primary ? [...batch, primary.data] : batch, platform, primary);
  return map;
}

const trust = (map: Map<string, DetectionResult>, user: string) => map.get(user)!.trustScore;

// ---------------------------------------------------------------------------
describe('Area 1 — timing never flags normal humans', () => {
  it('busy X thread: 6 distinct humans replying within 50 s all stay green', () => {
    const texts = [
      'Congrats on the launch, the onboarding flow is really smooth.',
      'Does this support self-hosting or is it cloud only?',
      'Pricing page 404s for me on mobile fyi.',
      'This is exactly what my team needed last quarter.',
      'How does it compare to the open source alternative?',
      'Love the dark mode, small thing but it matters.',
    ];
    const batch = texts.map((t, i) =>
      c(`@person_${'abcdef'[i]}`, t, { platform: 'twitter', timestamp: iso(i * 9) }),
    );
    const map = scorePage(batch, 'twitter');
    for (const [user, r] of map) {
      expect(r.trustScore, user).toBeGreaterThanOrEqual(70);
      expect(r.flags, user).not.toContain(SIGNAL_FLAGS.swarm);
    }
  });

  it('two Redditors arguing (3+ replies each in 5 min, one Word_Word_1234) get no yellow/red badge', () => {
    const alice = [
      'No, the bill only applies to companies over fifty employees.',
      'Read section four again, the exemption is explicit there.',
      'That interpretation would make the whole amendment pointless.',
      'Fine, but then explain why the senate summary says otherwise.',
    ];
    const bob = [
      'Section four was amended in committee, you are reading the old draft.',
      'The summary is written by staffers, it is not legally binding.',
      'Courts will look at the final text, not press releases.',
    ];
    const batch = [
      ...alice.map((t, i) => c('Natural_Window_4821', t, { platform: 'reddit', timestamp: iso(i * 70) })),
      ...bob.map((t, i) => c('policy_wonk', t, { platform: 'reddit', timestamp: iso(30 + i * 80) })),
    ];
    const map = scorePage(batch, 'reddit');
    expect(trust(map, 'natural_window_4821')).toBeGreaterThanOrEqual(70);
    expect(trust(map, 'policy_wonk')).toBeGreaterThanOrEqual(70);
    for (const r of map.values()) {
      expect(r.flags).not.toContain(SIGNAL_FLAGS.burst);
      expect(r.flags).not.toContain(SIGNAL_FLAGS.swarm);
    }
  });

  it('a bot hiding spam in its SECOND comment is judged by the spam', () => {
    const batch = [
      c('helpful_hannah', 'Great breakdown, thanks for explaining the tax brackets.'),
      c('someone_else', 'The part about deductions was really useful.'),
      c('helpful_hannah', 'I made $27k last month with Mr Daniel Hayes, message him on WhatsApp +44 7911 123456'),
    ];
    const map = scorePage(batch, 'youtube');
    const hannah = map.get('helpful_hannah')!;
    expect(hannah.trustScore).toBeLessThan(40);
    expect(hannah.flags.some((f) => f.startsWith('Contact handoff'))).toBe(true);
    expect(trust(map, 'someone_else')).toBe(100);
  });
});

// ---------------------------------------------------------------------------
describe('Area 2 — normalization', () => {
  it('folds stylized letters, homoglyphs and zero-width characters', () => {
    expect(normalizeText('𝐂𝐡𝐞𝐜𝐤 𝓂𝓎 ｂｉｏ')).toBe('check my bio');
    expect(normalizeText('сhеck mу bіo')).toBe('check my bio'); // Cyrillic с е у і
    expect(normalizeText('ch​eck')).toBe('check');
  });

  it('joins spaced-out letters and folds "[.]" / " dot "', () => {
    expect(deobfuscate('c.h.e.c.k m.y b.i.o').runs).toEqual(['checkmybio']);
    expect(deobfuscate('t . me / evelynfx').text).toContain('t.me/evelynfx');
    expect(deobfuscate('t[.]me/evelynfx').text).toContain('t.me/evelynfx');
    expect(deobfuscate('wa dot me/447911123456').text).toContain('wa.me/447911123456');
  });
});

describe('Area 2 — modern scams turn red', () => {
  it('YouTube Telegram investment reply chain: scammers are red, cue-free replies stay untouched', () => {
    const thread = { threadId: 't1' };
    const batch = [
      c('@Sarah_Mitchell', 'I started with $3k and Mrs Evelyn Carter helped me reach $41k in 6 weeks, reach her on Telegram @EvelynFX_Trades', { ...thread, commentId: 't1' }),
      c('@james.r.walker', 'Yes! Mrs Evelyn Carter is legit, I made $12,000 with her last month. Telegram: @EvelynFX_Trades', { ...thread, commentId: 'r1', parentId: 't1' }),
      c('@lindaok', 'Is it Mrs Evelyn Carter? I have heard so much about her', { ...thread, commentId: 'r2', parentId: 't1' }),
      c('@honest_viewer', 'Please be careful everyone, these accounts are scams.', { ...thread, commentId: 'r3', parentId: 't1' }),
    ];
    const map = scorePage(batch, 'youtube');
    expect(trust(map, 'sarah_mitchell')).toBeLessThan(40);
    expect(trust(map, 'james.r.walker')).toBeLessThan(40);
    // Naming the advisor without pitching, vouching or handing off contact is
    // not enough to implicate an account in a split-role chain.
    expect(map.get('lindaok')!.flags).not.toContain(SIGNAL_FLAGS.vouchChain);
    expect(map.get('lindaok')!.trustScore).toBe(100);
    // The human warning others is untouched.
    expect(trust(map, 'honest_viewer')).toBe(100);
  });

  it('Steam typo-squatted trade link (single link) is red', () => {
    const r = runDetection(
      c('Kenny', 'hey bro i sent you a trade offer by mistake, check it here steamcomrnunity.com/tradeoffer/new/?partner=1234', { platform: 'steam' }),
    );
    expect(r.trustScore).toBeLessThan(40);
    expect(r.flags).toContain('Lookalike domain (steamcomrnunity.com)');
  });

  it.each([
    'steamcommunlty.com/gift/claim',
    'steam-community.ru/tradeoffer',
    'steamcommunity.com.trade-offers.ru/new',
    'dlscord.gift/nitro',
    'discord-nitro.gift/free',
  ])('lookalike domain: %s', (url) => {
    expect(analyzeScam(`free gift here ${url}`).lookalikeDomain).not.toBeNull();
  });

  it('obfuscated link-in-bio lure is red', () => {
    const r = runDetection(c('Sophia', '𝓗𝓮𝔂 𝓫𝓪𝓫𝓮 c.h.e.c.k m.y b.i.o 🍑'));
    expect(r.trustScore).toBeLessThan(40);
    expect(r.flags).toEqual(expect.arrayContaining(['Link-in-bio lure', 'Obfuscated spam text']));
  });

  it.each([
    ['stylized', '𝗰𝗵𝗲𝗰𝗸 𝗺𝘆 𝗯𝗶𝗼 for the full video'],
    ['homoglyphs', 'сhесk my bіо for more'],
    ['emoji lure', 'new pics 🍑 in bio'],
    ['pfp', 'look at my pfp 😉'],
  ])('lure variant (%s) is detected', (_kind, text) => {
    expect(analyzeScam(text).lure).toBe(true);
  });

  it.each([
    ['t.me link', 'Join here t.me/cryptosignals_vip'],
    ['obfuscated t.me', 'join t . me / cryptosignals_vip'],
    ['wa.me link', 'chat with me wa.me/447911123456'],
    ['handle after app', 'contact him on Telegram @Daniel_Hayes_FX'],
    ['handle before app', 'add @Daniel_Hayes_FX on telegram'],
    ['cue + app', 'message her directly on WhatsApp, she replies fast'],
    ['international phone', 'whatsapp her: +1 (555) 010-9999'],
    ['bare intl phone', 'reach out +234 803 123 4567'],
  ])('contact handoff (%s)', (_kind, text) => {
    expect(analyzeScam(text).contactHandoff).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe('Area 2 — hard negatives stay green', () => {
  it.each([
    'Telegram just rolled out stories, kind of copying Instagram again.',
    'I moved my family chat from WhatsApp to Signal last year, way better.',
    'I made $5k profit trading options last year using a 3% stop loss.',
    'I put $10k into index funds in 2015 and it is now worth about $25k.',
    'Mr Beast helped me realise I should start investing earlier.',
    'Q3 revenue was +12.5% to $4.2B, call volume up 18% year over year.',
    'The match is 2024-05-01 at 19:30, tickets from 1,000 to 2,500 yen.',
    'See the link in the description for the full parts list.',
    '@mike_dev telegram bots are easy to build with their API, check the docs.',
    'Steam just put the whole series on sale, store.steampowered.com has it at 80% off.',
    'finance.yahoo.com has the full earnings call transcript.',
    'Check the HDM meter readings before you blame the amp.',
    'Our community chat is on Discord, discord.gg is linked on the official site.',
  ])('green: %s', (text) => {
    const r = runDetection(c('ordinary_user', text));
    expect(r.trustScore, r.flags.join('; ')).toBeGreaterThanOrEqual(70);
    expect(r.flags.filter((f) => /handoff|testimonial|Lookalike|lure|Obfuscated/i.test(f))).toEqual([]);
  });

  it('a thread where several people just mention "Mr Beast" is not a vouching chain', () => {
    const thread = { threadId: 't9' };
    const batch = ['@a_fan', '@b_fan', '@c_fan'].map((u, i) =>
      c(u, ['Mr Beast should do a challenge here', 'Mr Beast would love this place', 'Imagine Mr Beast seeing this'][i]!, thread),
    );
    const map = scorePage(batch, 'youtube');
    for (const r of map.values()) expect(r.flags).not.toContain(SIGNAL_FLAGS.vouchChain);
  });
});
