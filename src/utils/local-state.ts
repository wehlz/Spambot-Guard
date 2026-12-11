import { browser } from 'wxt/browser';
// Not the core barrel: the background worker imports this file too.
import { normalizeUsername } from '../core/normalize';

export const ACCOUNT_CHOICES_KEY = 'accountChoices';
export const MONTHLY_STATS_KEY = 'monthlyStats';

export interface AccountChoices {
  trusted: string[];
  hidden: string[];
}

export interface MonthlyStats {
  /** Local calendar month, YYYY-MM. */
  month: string;
  checked: number;
  scamsFlagged: number;
  hidden: number;
}

export type AccountChoice = 'trust' | 'hide';

export const emptyAccountChoices = (): AccountChoices => ({ trusted: [], hidden: [] });

export function accountKey(platform: string, username: string | null | undefined): string {
  const normalized = normalizeUsername(username);
  return normalized ? `${platform}:${normalized}` : '';
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string' && !!item))] : [];
}

export function mergeAccountChoices(stored: unknown): AccountChoices {
  const value = stored && typeof stored === 'object' ? stored as Partial<AccountChoices> : {};
  const trusted = stringList(value.trusted);
  const trustedSet = new Set(trusted);
  return { trusted, hidden: stringList(value.hidden).filter((key) => !trustedSet.has(key)) };
}

export async function loadAccountChoices(): Promise<AccountChoices> {
  try {
    const stored = await browser.storage.local.get(ACCOUNT_CHOICES_KEY);
    return mergeAccountChoices(stored[ACCOUNT_CHOICES_KEY]);
  } catch {
    return emptyAccountChoices();
  }
}

/** Trust and hide are mutually exclusive; the latest explicit choice wins. */
export async function saveAccountChoice(key: string, choice: AccountChoice): Promise<AccountChoices> {
  const current = await loadAccountChoices();
  const trusted = new Set(current.trusted);
  const hidden = new Set(current.hidden);
  if (choice === 'trust') {
    hidden.delete(key);
    trusted.add(key);
  } else {
    trusted.delete(key);
    hidden.add(key);
  }
  const next = { trusted: [...trusted].sort(), hidden: [...hidden].sort() };
  await browser.storage.local.set({ [ACCOUNT_CHOICES_KEY]: next });
  return next;
}

export async function clearAccountChoices(list: keyof AccountChoices): Promise<AccountChoices> {
  const current = await loadAccountChoices();
  const next = { ...current, [list]: [] };
  await browser.storage.local.set({ [ACCOUNT_CHOICES_KEY]: next });
  return next;
}

/** The user's local calendar month, not UTC (month boundaries match their clock). */
export function localMonth(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function mergeMonthlyStats(stored: unknown, now = new Date()): MonthlyStats {
  const month = localMonth(now);
  const value = stored && typeof stored === 'object' ? stored as Partial<MonthlyStats> : {};
  const count = (input: unknown) => typeof input === 'number' && Number.isFinite(input) && input >= 0 ? Math.floor(input) : 0;
  if (value.month !== month) return { month, checked: 0, scamsFlagged: 0, hidden: 0 };
  return {
    month,
    checked: count(value.checked),
    scamsFlagged: count(value.scamsFlagged),
    hidden: count(value.hidden),
  };
}

export async function loadMonthlyStats(now = new Date()): Promise<MonthlyStats> {
  try {
    const stored = await browser.storage.local.get(MONTHLY_STATS_KEY);
    return mergeMonthlyStats(stored[MONTHLY_STATS_KEY], now);
  } catch {
    return mergeMonthlyStats(undefined, now);
  }
}

export type MonthlyDelta = Partial<Pick<MonthlyStats, 'checked' | 'scamsFlagged' | 'hidden'>>;

const increment = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;

let monthlyWrites: Promise<unknown> = Promise.resolve();

/**
 * Read-modify-write, queued so overlapping calls can't drop each other's
 * increments. Content scripts send their deltas to the background worker,
 * which makes this the only writer across tabs.
 */
export function addMonthlyStats(delta: MonthlyDelta, now = new Date()): Promise<MonthlyStats> {
  const write = monthlyWrites.then(async () => {
    const current = await loadMonthlyStats(now);
    const next: MonthlyStats = {
      ...current,
      checked: current.checked + increment(delta.checked),
      scamsFlagged: current.scamsFlagged + increment(delta.scamsFlagged),
      hidden: current.hidden + increment(delta.hidden),
    };
    await browser.storage.local.set({ [MONTHLY_STATS_KEY]: next });
    return next;
  });
  monthlyWrites = write.catch(() => undefined);
  return write;
}

export async function resetMonthlyStats(now = new Date()): Promise<MonthlyStats> {
  const next = mergeMonthlyStats(undefined, now);
  await browser.storage.local.set({ [MONTHLY_STATS_KEY]: next });
  return next;
}
