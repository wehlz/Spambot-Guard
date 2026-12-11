// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const store: Record<string, unknown> = {};
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (key: string) => key in store ? { [key]: store[key] } : {},
        set: async (items: Record<string, unknown>) => void Object.assign(store, items),
      },
    },
  },
}));

const {
  ACCOUNT_CHOICES_KEY,
  MONTHLY_STATS_KEY,
  accountKey,
  addMonthlyStats,
  clearAccountChoices,
  loadMonthlyStats,
  mergeMonthlyStats,
  resetMonthlyStats,
  saveAccountChoice,
} = await import('../src/utils/local-state');
const { applyTrustedAccounts, isHiddenAccount } = await import('../src/content/account-choices');
const { runDetection } = await import('../src/core');
const { renderDetails, TRUSTED_TEXT } = await import('../src/content/ui/details');
const { monthlyCounter } = await import('../src/content/monthly-counter');

beforeEach(() => {
  for (const key of Object.keys(store)) delete store[key];
});

describe('local account choices', () => {
  it('stores normalized platform-scoped keys and makes trust/hide mutually exclusive', async () => {
    const key = accountKey('youtube', ' @Example_User ');
    expect(key).toBe('youtube:example_user');
    await saveAccountChoice(key, 'hide');
    expect(store[ACCOUNT_CHOICES_KEY]).toEqual({ trusted: [], hidden: [key] });
    await saveAccountChoice(key, 'trust');
    expect(store[ACCOUNT_CHOICES_KEY]).toEqual({ trusted: [key], hidden: [] });
  });

  it('clears either list without touching the other', async () => {
    await saveAccountChoice('youtube:trusted', 'trust');
    await saveAccountChoice('reddit:hidden', 'hide');
    expect(await clearAccountChoices('trusted')).toEqual({ trusted: [], hidden: ['reddit:hidden'] });
  });

  it('trusted accounts are never flagged in the display map, without changing the engine result', () => {
    const raw = runDetection({
      username: '@helper',
      content: 'Verify paypal.com',
      links: [{ text: 'paypal.com', href: 'https://evil.example/login' }],
      platform: 'youtube',
      url: 'x',
    });
    const map = new Map([['helper', raw]]);
    const display = applyTrustedAccounts(map, { trusted: ['youtube:helper'], hidden: [] });
    expect(display.get('helper')).toMatchObject({ trustScore: 100, suspicionLevel: 'low', flags: [] });
    expect(map.get('helper')!.trustScore).toBeLessThan(70);
  });

  it("a trusted account's details say it is trusted, never that its checks found nothing", () => {
    const raw = runDetection({
      username: '@helper',
      content: 'Verify paypal.com',
      links: [{ text: 'paypal.com', href: 'https://evil.example/login' }],
      platform: 'youtube',
      url: 'x',
    });
    const trusted = applyTrustedAccounts(new Map([['helper', raw]]), { trusted: ['youtube:helper'], hidden: [] }).get('helper')!;
    expect(trusted.checkSummary).toBeUndefined();
    const box = document.createElement('div');
    box.append(renderDetails(trusted, { showSourceContext: false }));
    expect(box.textContent).toContain(TRUSTED_TEXT);
    expect(box.textContent).not.toContain('0 signals');
    expect(box.textContent).not.toContain('No scam or bot signals detected');
  });

  it('hidden choices remain platform-scoped', () => {
    const choices = { trusted: [], hidden: ['reddit:helper'] };
    expect(isHiddenAccount({ platform: 'reddit', username: '@Helper' }, choices)).toBe(true);
    expect(isHiddenAccount({ platform: 'youtube', username: '@Helper' }, choices)).toBe(false);
  });
});

describe('monthly local counters', () => {
  const december = new Date(2026, 11, 10, 12);
  const january = new Date(2027, 0, 1, 0, 1);

  it('adds nonnegative first-time scan deltas and persists locally', async () => {
    await addMonthlyStats({ checked: 12, scamsFlagged: 2, hidden: 1 }, december);
    await addMonthlyStats({ checked: 3, scamsFlagged: 1, hidden: 2 }, december);
    expect(store[MONTHLY_STATS_KEY]).toEqual({ month: '2026-12', checked: 15, scamsFlagged: 3, hidden: 3 });
  });

  it('overlapping updates never drop an increment', async () => {
    await Promise.all([
      addMonthlyStats({ checked: 5, scamsFlagged: 1 }, december),
      addMonthlyStats({ checked: 7, hidden: 2 }, december),
      addMonthlyStats({ checked: 1 }, december),
    ]);
    expect(store[MONTHLY_STATS_KEY]).toEqual({ month: '2026-12', checked: 13, scamsFlagged: 1, hidden: 2 });
  });

  it('a failed write does not block later updates', async () => {
    const storage = (await import('wxt/browser')).browser.storage.local;
    const set = vi.spyOn(storage, 'set').mockRejectedValueOnce(new Error('quota'));
    await expect(addMonthlyStats({ checked: 1 }, december)).rejects.toThrow('quota');
    await addMonthlyStats({ checked: 2 }, december);
    expect(store[MONTHLY_STATS_KEY]).toMatchObject({ checked: 2 });
    set.mockRestore();
  });

  it('counts each comment once per page, however often the scanner re-reads it', () => {
    const counter = monthlyCounter();
    const comment = (username: string, content: string, scam = false, hidden = false) => ({ data: { username, content }, scam, hidden });
    expect(counter.count([comment('a', 'hi'), comment('b', 'scam', true, true)])).toEqual({ checked: 2, scamsFlagged: 1, hidden: 1 });
    // Same comments re-read after replies expanded, plus one new comment.
    expect(counter.count([comment('a', 'hi'), comment('b', 'scam', true, true), comment('c', 'new')])).toEqual({ checked: 1, scamsFlagged: 0, hidden: 0 });
    // A comment that only later became a hidden scam (coordination found it) counts for those then.
    expect(counter.count([comment('a', 'hi', true, true)])).toEqual({ checked: 0, scamsFlagged: 1, hidden: 1 });
    counter.reset();
    expect(counter.count([comment('a', 'hi')])).toEqual({ checked: 1, scamsFlagged: 0, hidden: 0 });
  });

  it('starts clean at the next local calendar month', async () => {
    store[MONTHLY_STATS_KEY] = { month: '2026-12', checked: 99, scamsFlagged: 8, hidden: 7 };
    expect(await loadMonthlyStats(january)).toEqual({ month: '2027-01', checked: 0, scamsFlagged: 0, hidden: 0 });
    expect(mergeMonthlyStats({ month: '2027-01', checked: -1, scamsFlagged: Number.NaN, hidden: 2.9 }, january))
      .toEqual({ month: '2027-01', checked: 0, scamsFlagged: 0, hidden: 2 });
  });

  it('reset writes a zeroed record for the current month', async () => {
    store[MONTHLY_STATS_KEY] = { month: '2026-12', checked: 20, scamsFlagged: 4, hidden: 3 };
    expect(await resetMonthlyStats(december)).toEqual({ month: '2026-12', checked: 0, scamsFlagged: 0, hidden: 0 });
  });
});
