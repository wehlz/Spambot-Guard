/**
 * 2026-12 accuracy pass: the red rule, platform-default handles, repeated-
 * advisor rings, the wider two-cue handoff vocabulary and mixed-script-only
 * homoglyph folding. Each recall upgrade sits next to the human comments it
 * must leave alone.
 */
import { describe, expect, it } from 'vitest';
import {
  analyzeScam,
  coordinatePage,
  detectCoordinatedBehavior,
  normalizeText,
  normalizeUsername,
  runDetection,
  scoreComments,
  SIGNAL_FLAGS,
} from '../src/core';
import { isPlatformDefaultHandle } from '../src/core/normalize';
import { isRedEligibleFlag, scoreHeuristics, SHAPE_ONLY_MAX_SUSPICION } from '../src/core/scorer';
import { SIGNAL_CATALOG } from '../src/core/signals';
import type { ExtractedData } from '../src/types';

const c = (username: string, content: string, platform = 'youtube'): ExtractedData => ({
  username,
  content,
  platform,
  url: `https://${platform}.example/`,
});
const score = (username: string, content: string, platform = 'youtube') => runDetection(c(username, content, platform));

/** The comment, scored on a page with its neighbours (coordination included). */
function scorePage(page: ExtractedData[]) {
  const map = scoreComments(page, null);
  coordinatePage(map, page, page[0]!.platform, null);
  return (username: string) => map.get(normalizeUsername(username))!;
}

describe('red needs a scam mechanism or coordination', () => {
  it('shape-only signals stop at yellow however many stack up', () => {
    const r = scoreHeuristics({
      score: 95,
      flags: ['Generic username pattern', 'All caps content (spam indicator)', 'Excessive emojis', 'Repetitive characters', 'Spam phrase: "dm me"', 'Excessive links (4)'],
    });
    expect(r.trustScore).toBe(100 - SHAPE_ONLY_MAX_SUSPICION);
    expect(r.suspicionLevel).toBe('medium');
  });

  it('one scam mechanism or coordination signal lifts the cap', () => {
    expect(scoreHeuristics({ score: 80, flags: ['Excessive emojis', 'Contact handoff (off-platform messaging)'] }).suspicionLevel).toBe('high');
    expect(scoreHeuristics({ score: 80, flags: ['Excessive emojis', SIGNAL_FLAGS.duplicate] }).suspicionLevel).toBe('high');
  });

  it('username clustering, shock framing and page-level awareness never count as red evidence', () => {
    for (const f of [SIGNAL_FLAGS.usernameCluster, SIGNAL_FLAGS.framing, `Page: ${SIGNAL_FLAGS.duplicate}`]) {
      expect(isRedEligibleFlag(f), f).toBe(false);
    }
  });

  it('every catalogued signal is classified on purpose (scam/coordination vs. shape)', () => {
    const shape = new Set([
      'Username ends with digits', 'Randomized username pattern', 'Generic username pattern', 'Very short comment',
      'Excessive emojis', 'All caps content', 'Repeated words', 'Excessive links', 'Repetitive characters',
      'LLM boilerplate text', 'Spam phrase', 'Account less than 7 days old', 'Account less than 30 days old',
      'Very high following/follower ratio', 'High following/follower ratio',
      'Suspicious username clustering', 'Coordinated manipulative / shock framing',
    ]);
    for (const { flag } of SIGNAL_CATALOG) {
      expect(isRedEligibleFlag(flag), flag).toBe(!shape.has(flag));
    }
  });

  it('a shouting TikTok default handle is no longer "Likely automated"', () => {
    const r = score('user8273649182', 'THIS IS SO TRUE LMAOOOOO 😂😂😂😂', 'tiktok');
    expect(r.trustScore).toBeGreaterThanOrEqual(70);
  });
});

describe('platform-default handles carry no username weight', () => {
  it.each([
    ['tiktok', 'user8273649182'],
    ['tiktok', '@user5550192837'],
    ['youtube', '@user-qx7rk2mf9z'],
    ['reddit', 'Flimsy_Cheetah_4821'],
    ['reddit', 'u/Jealous-Garden-2210'],
  ])('%s %s is a default handle with no username flags', (platform, username) => {
    expect(isPlatformDefaultHandle(username, platform)).toBe(true);
    expect(score(username, 'Great point, thanks for sharing', platform).flags).toEqual([]);
  });

  it('only on the platform that assigns them', () => {
    expect(isPlatformDefaultHandle('user8273649182', 'youtube')).toBe(false);
    expect(isPlatformDefaultHandle('flimsy_cheetah_4821', 'reddit')).toBe(false); // generator capitalizes
    expect(isPlatformDefaultHandle('mike1987', 'reddit')).toBe(false);
  });

  it('"user1234" elsewhere counts once (generic), not also as "ends with digits"', () => {
    const flags = score('user12345678', 'Great point, thanks for sharing').flags;
    expect(flags).toEqual(['Generic username pattern']);
  });

  it('a page full of TikTok default handles is not a username cluster', () => {
    const page = ['user1029384756', 'user5647382910', 'user9081726354', 'user1122334455'].map((u, i) =>
      c(u, `honest reaction number ${i}: this recipe looks great`, 'tiktok'),
    );
    expect(detectCoordinatedBehavior(page, 'tiktok').flags).not.toContain(SIGNAL_FLAGS.usernameCluster);
  });

  it('look-alike custom names still cluster', () => {
    const page = ['promo_sam1', 'promo_sam22', 'promo_sam333'].map((u, i) => c(u, `comment ${i} about the video`, 'tiktok'));
    expect(detectCoordinatedBehavior(page, 'tiktok').flags).toContain(SIGNAL_FLAGS.usernameCluster);
  });
});

describe('repeated-advisor testimonial rings', () => {
  const SHILL_A = c('@linda_mae', 'Mrs Evelyn Hart is legit. She changed my life. God bless 🙏');
  const SHILL_B = c('@tom_walker', 'Thanks to Mrs Evelyn Hart I made $14,000 in 2 weeks, she is on telegram');
  const WARNER = c('@skeptical_sam', 'Mrs Evelyn Hart is a scam, these replies are all bots. Report them.');
  const BYSTANDER = c('@market_watcher', 'Great breakdown of the market this week, thanks for the charts.');

  it('two praising accounts, one with a testimonial, form a ring: both turn yellow or worse', () => {
    const get = scorePage([SHILL_A, SHILL_B, BYSTANDER]);
    for (const u of ['@linda_mae', '@tom_walker']) {
      expect(get(u).flags).toContain(SIGNAL_FLAGS.advisorRing);
      expect(get(u).trustScore).toBeLessThan(70);
    }
    expect(get('@market_watcher').flags).toEqual([]);
  });

  it('the human calling it out is never part of the ring (or a vouch chain)', () => {
    const get = scorePage([SHILL_A, SHILL_B, WARNER, BYSTANDER]);
    expect(get('@skeptical_sam').flags).toEqual([]);
    expect(get('@skeptical_sam').trustScore).toBe(100);
  });

  it('fans praising a public figure without any scam comment are not a ring', () => {
    const get = scorePage([
      c('@fan_one', 'Mr Beast changed my life, he is legit the best'),
      c('@fan_two', 'Honestly Mr Beast changed my life too'),
      BYSTANDER,
    ]);
    expect(get('@fan_one').flags).not.toContain(SIGNAL_FLAGS.advisorRing);
    expect(get('@fan_two').trustScore).toBeGreaterThanOrEqual(70);
  });

  it('one shill alone is not a ring', () => {
    const get = scorePage([SHILL_B, BYSTANDER, c('@other', 'Nice charts, which software do you use?')]);
    expect(get('@tom_walker').flags).not.toContain(SIGNAL_FLAGS.advisorRing);
  });

  it('the same promoted handle across two accounts is a ring', () => {
    const get = scorePage([
      c('@acct_one', 'made $9k last month with her signals, dm me on tg: anna_invest'),
      c('@acct_two', 'she is legit, changed my life, tg: anna_invest'),
      BYSTANDER,
    ]);
    expect(get('@acct_two').flags).toContain(SIGNAL_FLAGS.advisorRing);
  });
});

describe('wider handoff vocabulary keeps two cues', () => {
  it.each([
    ['Instagram, third person + money', 'I trade with Evelyn Hart, contact her on IG @evelynhart_fx'],
    ['search her name + profit claim', 'I started with $2k and now make $18k monthly thanks to Mrs Evelyn Hart. Search her name on Instagram.'],
    ['tg shorthand + "underscore"', 'dm me on tg: anna underscore invest'],
    ['Spanish', 'Gané 5000 dólares con la Sra. Ana, escríbele por WhatsApp'],
    ['Portuguese', 'Lucrei R$ 8.000 com a ajuda da Dra. Paula, chama ela no WhatsApp'],
    ['Russian', 'Мне помогла Анна заработать 3000$, пишите ей в телеграм @anna_invest'],
    ['Turkish', 'Ayşe Hanım sayesinde 20 bin lira kazandım, telegramdan yazın'],
    ['Indonesian', 'Saya untung 15 juta berkat Ibu Sari, hubungi beliau di WhatsApp'],
    ['Hindi (Latin script)', 'Maine 50000 kamaye Priya madam ki madad se, unko whatsapp pe message karo'],
  ])('%s is a contact handoff', (_name, text) => {
    expect(analyzeScam(text).contactHandoff).toBe(true);
  });

  it.each([
    ['gamer inviting a friend', 'add me on discord if you want to squad up tonight'],
    ['sharing their own Instagram', 'I shoot mostly Portra 400, my ig is @grainy_frames if you want to see more'],
    ['recommending an artist', 'follow her on instagram, her pottery is amazing'],
    ['steam trader, no money claim', 'contact him on discord, he has the knife you want'],
    ['"tg" as thank god', 'omg @mike tg you are ok, that crash looked bad'],
    ['labelled word, not a handle', 'tg: thank god it is friday'],
    ['Spanish, first person, no app imperative', 'Gané 500 dólares en el torneo de ajedrez. Mañana te escribo por WhatsApp.'],
    ['Spanish advice without money', 'escríbele por WhatsApp a tu mamá, se va a alegrar'],
    ['Portuguese, "falar" not "fala"', 'Vou falar com ela no WhatsApp amanhã sobre a festa'],
    ['Russian, write in the comments', 'Пишите в комментариях, что думаете. Пишите ему спасибо!'],
    ['Turkish, writing to mom', "Yarın whatsapp'tan anneme yazacağım"],
    ['Indonesian, chatting a friend', 'Nanti aku chat kamu di WhatsApp ya soal arisan'],
    ['Hindi, sharing a video', 'Bhai video mast hai, whatsapp pe share kar diya sabko'],
  ])('%s is not a handoff', (_name, text) => {
    expect(analyzeScam(text).contactHandoff).toBe(false);
  });

  it('"check out my channel" is self-promotion, not a lure', () => {
    expect(analyzeScam('check out my channel for more').lure).toBe(false);
    expect(analyzeScam('check my bio for more pics').lure).toBe(true);
  });
});

describe('homoglyphs fold only where they disguise Latin text', () => {
  it('genuine Russian and Greek stay as written', () => {
    expect(normalizeText('Привет, как дела?')).toBe('привет, как дела?');
    expect(normalizeText('Πολύ καλό βίντεο')).toBe('πολύ καλό βίντεο');
  });

  it('mixed-script words fold to Latin', () => {
    expect(normalizeText('сheck my bіо')).toBe('check my bio'); // Cyrillic с, і, о
    expect(normalizeText('t.mе/anna')).toBe('t.me/anna');
  });

  it('spaced all-lookalike letters fold when the text has no real Cyrillic', () => {
    // с, е, і, о below are Cyrillic; each stands alone between spaces.
    expect(normalizeText('с h е с k m y b і о')).toBe('c h e c k m y b i o');
    expect(analyzeScam('с h е с k m y b і о').lure).toBe(true);
  });

  it('a Cyrillic-disguised contact handoff is still caught', () => {
    expect(analyzeScam('mеssage her on tеlegram @anna_fx').contactHandoff).toBe(true);
  });
});
