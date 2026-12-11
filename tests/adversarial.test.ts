/**
 * Adversarial regression suite: eval/datasets/adversarial-probe.jsonl holds
 * scam families and hard negatives that are NOT in the seed set. Gates:
 * recall ≥ 85% and ZERO humans below green, plus the coordination-scale and
 * homoglyph-domain fixes.
 */
import { describe, expect, it } from 'vitest';
import { loadRecords, predict } from '../eval/run';
import {
  analyzeScam,
  coordinatePage,
  deobfuscate,
  detectCoordinatedBehavior,
  normalizeText,
  normalizeUsername,
  runDetection,
  scoreComments,
  SIGNAL_FLAGS,
} from '../src/core';
import type { ExtractedData } from '../src/types';

describe('adversarial probe dataset', () => {
  const preds = predict(loadRecords(['eval/datasets/adversarial-probe.jsonl']));
  const humans = preds.filter((p) => p.label === 'human');
  const bots = preds.filter((p) => p.label === 'bot');

  it('has the expected shape (68 humans incl. 43 hard negatives, 33 scams incl. a ring and multilingual handoffs)', () => {
    expect(humans).toHaveLength(68);
    expect(bots).toHaveLength(33);
  });

  it('keeps every human green (human FPR = 0%)', () => {
    const flagged = humans.filter((p) => p.trustScore < 70).map((p) => `${p.id} ${p.trustScore} ${p.flags.join('; ')}`);
    expect(flagged).toEqual([]);
  });

  it('catches ≥ 85% of the evasive scams', () => {
    const caught = bots.filter((p) => p.trustScore < 70).length;
    expect(caught / bots.length).toBeGreaterThanOrEqual(0.85);
  });
});

describe('homoglyph domains are judged on the raw text', () => {
  it('does not treat dotted Cyrillic prose as a bare domain', () => {
    const text = 'Это пояснение beta.то есть обычный текст, а не ссылка.';
    expect(analyzeScam(text).lookalikeDomain).toBeNull();
  });

  it('Cyrillic "е" in stеamcommunity.com is a lookalike domain, red on its own', () => {
    const text = 'Free skins! claim here: stеamcommunity.com/gift/claim';
    expect(analyzeScam(text).lookalikeDomain).toBe('stеamcommunity.com');
    expect(runDetection({ username: 'giveaway', content: text, platform: 'steam', url: 'x' }).trustScore).toBeLessThan(40);
  });

  it('Greek omicron inside a Latin label is caught for any brand', () => {
    expect(analyzeScam('login at discοrd-nitro.gift').lookalikeDomain).not.toBeNull();
  });

  it('keeps explicit and anchor-destination IDN phishing links detectable', () => {
    expect(analyzeScam('open https://stеamcommunity.com/login').lookalikeDomain).toBe('stеamcommunity.com');
    expect(analyzeScam('open https://xn--stamcommunity-x3k.com/login').lookalikeDomain).toBe('stеamcommunity.com');
    const linked = runDetection({
      username: 'helpful_user',
      content: 'Use the support page here.',
      links: [{ text: 'support page', href: 'https://xn--stamcommunity-x3k.com/login' }],
      platform: 'steam',
      url: 'https://steamcommunity.com/',
    });
    expect(linked.flags).toContain('Lookalike domain (stеamcommunity.com)');
    expect(linked.suspicionLevel).toBe('high');
  });

  it('genuine domains and all-Cyrillic text are clean', () => {
    for (const t of [
      'Verify files: https://steamcommunity.com/sharedfiles/filedetails/?id=1',
      'Новости на яндекс.рф и ещё.раз',
      'Привет, как дела? Всё хорошо.',
    ]) {
      expect(analyzeScam(t).lookalikeDomain, t).toBeNull();
    }
  });

  it('a sentence-ending period after an official domain is not glued to the next word', () => {
    expect(deobfuscate(normalizeText('go to help.steampowered.com. Never trust anyone')).text).toContain(
      'help.steampowered.com never',
    );
    expect(analyzeScam('go to help.steampowered.com. Never trust anyone').lookalikeDomain).toBeNull();
    // Obfuscated hosts are still joined.
    expect(analyzeScam('steamcommunlty . ru / trade').lookalikeDomain).toBe('steamcommunlty.ru');
  });
});

describe('quote-like contraction normalization', () => {
  it('catches the backtick contraction evasion in finance + off-platform context', () => {
    const text = 'My forex mentor grew $500 to $9,000. HE`S MOSTLY ON TELEGRAMS.';
    expect(normalizeText(text)).toContain("he's mostly on telegrams");
    const scam = analyzeScam(text);
    expect(scam.contactHandoff).toBe(true);
    expect(scam.evasion).toBe(true);
    expect(runDetection({ username: 'mentor_fan', content: text, platform: 'youtube', url: 'x' }).suspicionLevel).toBe('high');
  });

  it('accepts tightly bounded hes/shes variants but leaves normal prose clean', () => {
    expect(analyzeScam('My forex profits doubled. HES MOSTLY ON TELEGRAMS.').contactHandoff).toBe(true);
    for (const text of [
      "He's mostly on Telegrams sharing vacation photos.",
      'Shes mostly on WhatsApp for the family group chat.',
      'The finance lecture discussed how Telegram channels spread rumors.',
    ]) {
      expect(analyzeScam(text).contactHandoff, text).toBe(false);
      expect(runDetection({ username: 'normal_user', content: text, platform: 'youtube', url: 'x' }).suspicionLevel).toBe('low');
    }
  });
});

describe('scam families need two cues, never a keyword', () => {
  const families = (t: string) => {
    const s = analyzeScam(t);
    return { fakeSupport: s.fakeSupport, recovery: s.recovery, walletDrainer: s.walletDrainer, giveaway: s.giveaway, payoutShill: s.payoutShill, adultLure: s.adultLure };
  };
  const none = { fakeSupport: false, recovery: false, walletDrainer: false, giveaway: false, payoutShill: false, adultLure: false };

  it.each([
    ['fakeSupport', 'Your Discord account has been flagged for suspicious trades. Message me to sort it out.'],
    ['fakeSupport', 'Pending ban on your profile. Send me a friend request and I will clear it.'],
    ['recovery', 'Scammed out of your USDT? I helped many people retrieve stolen funds, contact me.'],
    ['recovery', 'Got my hacked account back in a day thanks to @fixit_pro, he is legit'],
    ['walletDrainer', 'Your wallet is compromised, revalidate it at secure-dapp.net immediately'],
    ['walletDrainer', 'Airdrop live, connect here: free-claims.top/connect-wallet'],
    ['giveaway', 'Congratulations, you have won our iPhone giveaway! Text the admin on WhatsApp to collect.'],
    ['payoutShill', 'She is the best, I received another withdrawal today 🙏'],
    ['adultLure', 'my uncensored pics are not allowed here 😏 you know where to look'],
  ] as const)('%s: %s', (family, text) => {
    expect(families(text)[family]).toBe(true);
  });

  it.each([
    'If you cheat your account will be banned, simple as that.',
    'There is no way to recover lost crypto without the seed phrase.',
    'My wallet needs to sync for a while after the firmware update.',
    'Real airdrops never ask you to connect your wallet on a random site.',
    'I got picked as a winner in the office raffle lol',
    'Just got my first payout from the YouTube partner program!',
    'Check out my profile for the full woodworking build log',
    'Congrats to whoever won the giveaway, the stream was great',
  ])('hard negative stays clean: %s', (text) => {
    expect(families(text)).toEqual(none);
  });
});

// ---------------------------------------------------------------------------
// Coordination: cap, OP retention and stacking
// ---------------------------------------------------------------------------

const T0 = Date.UTC(2026, 10, 30, 12);
const WORDS = 'camera lighting editing music ending intro recipe garden workshop bench saw glue wood finish stain sanding clamp joint table shelf drawer router chisel plane grain oak walnut maple pine budget tools beginner advice mistake lesson weekend project garage coffee morning tutorial voice pace detail patience skill honest favorite channel series episode tip trick cost price store brand quality'.split(' ');
const SYL = 'ka lo mi ra ten bo vi sun dar el an jo ma ri ko lu ze pa ny ce'.split(' ');

function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
}

/** Distinct, human-looking filler: no digit names, no shared templates. */
function filler(n: number, seed: number, stepMs = 3_600_000): ExtractedData[] {
  const r = rng(seed);
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)]!;
  return Array.from({ length: n }, (_, i) => ({
    username: `@${pick(SYL)}${pick(SYL)}${pick(SYL)}_${pick(SYL)}${pick(SYL)}`,
    content: Array.from({ length: 8 + Math.floor(r() * 10) }, () => pick(WORDS)).join(' '),
    platform: 'youtube',
    url: 'x',
    timestamp: new Date(T0 - (i + 10) * stepMs).toISOString(),
  }));
}

const BOTS = ['@jenny_k_1993', '@markus.weber', '@olivia_trades_', '@chris_p_bacon'];
const COPYPASTA = 'This is exactly what I needed to hear today, sharing with everyone I know right now!';
const botComments = (): ExtractedData[] =>
  Array.from({ length: 8 }, (_, b) => ({
    username: BOTS[b % 4]!,
    content: COPYPASTA,
    platform: 'youtube',
    url: 'x',
    timestamp: new Date(T0 + b * 15_000).toISOString(),
  }));

function scorePage(comments: ExtractedData[], withOp = true) {
  const primary = withOp
    ? runDetection({ username: '@the_channel', content: 'New video: my workshop build', platform: 'youtube', url: 'x' })
    : null;
  const map = scoreComments(comments, primary);
  const batch = primary ? [...comments, primary.data] : comments;
  const outcome = coordinatePage(map, batch, 'youtube', primary);
  return { map, outcome };
}

describe('coordination at thread scale', () => {
  it.each([
    ['#5 of 60', 5, 60],
    ['#81 of 100 (past the old 80 cap)', 81, 100],
    ['#300 of 400', 300, 400],
  ])('copypasta + reply swarm at %s drops EVERY participant to ≤ 65', (_label, at, total) => {
    const page = filler(total - 8, 42);
    page.splice(at, 0, ...botComments());
    const { map } = scorePage(page);
    for (const u of BOTS) {
      const r = map.get(normalizeUsername(u))!;
      expect(r.flags, u).toEqual(expect.arrayContaining([SIGNAL_FLAGS.duplicate, SIGNAL_FLAGS.swarm]));
      expect(r.trustScore, u).toBeLessThanOrEqual(65);
    }
    expect([...map.values()].filter((r) => r.trustScore < 70)).toHaveLength(BOTS.length);
  });

  it('a single coordination signal alone keeps a clean account green', () => {
    // 3 accounts share a long template, spread over days and through the
    // thread (adjacent copies would be DOM-order swarm evidence): duplicate only.
    const page = filler(30, 3);
    BOTS.slice(1).forEach((u, i) =>
      page.splice(i * 15, 0, { username: u, content: COPYPASTA, platform: 'youtube', url: 'x', timestamp: new Date(T0 - i * 86_400_000).toISOString() }),
    );
    const { map } = scorePage(page);
    for (const u of BOTS.slice(1)) {
      const r = map.get(normalizeUsername(u))!;
      expect(r.flags).toContain(SIGNAL_FLAGS.duplicate);
      expect(r.flags).not.toContain(SIGNAL_FLAGS.swarm);
      expect(r.trustScore).toBeGreaterThanOrEqual(70);
    }
  });

  it('a busy 400-comment thread (one reply per second) stays entirely green', () => {
    const { map, outcome } = scorePage(filler(400, 7, 1_000), false);
    expect(outcome.coordinated.involvedUsernames).toEqual([]);
    expect([...map.values()].filter((r) => r.trustScore < 70)).toEqual([]);
  });

  it('the OP is never truncated by the batch cap', () => {
    // OP appended LAST (as the content script does) on a 450-comment page,
    // posting the same template as two commenters inside the cap.
    const page = filler(448, 11);
    const two = BOTS.slice(0, 2).map((u, i) => ({ username: u, content: COPYPASTA, platform: 'youtube', url: 'x', timestamp: new Date(T0 + i * 86_400_000).toISOString() }));
    const op: ExtractedData = { username: '@the_channel', content: COPYPASTA, platform: 'youtube', url: 'x' };
    const result = detectCoordinatedBehavior([...two, ...page, op], 'youtube', { opUsernames: [op.username] });
    expect(result.userEvidence['the_channel']?.signals).toContain('duplicate');
  });

  it('400 comments are analyzed fast (no quadratic blow-up in practice)', () => {
    const page = filler(400, 5, 1_000);
    const t = performance.now();
    detectCoordinatedBehavior(page, 'youtube');
    expect(performance.now() - t).toBeLessThan(1_000);
  });
});
