import { browser } from 'wxt/browser';
import { normalizeUsername } from '../core';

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

export async function addMonthlyStats(
  delta: Partial<Pick<MonthlyStats, 'checked' | 'scamsFlagged' | 'hidden'>>,
  now = new Date(),
): Promise<MonthlyStats> {
  const current = await loadMonthlyStats(now);
  const next: MonthlyStats = {
    ...current,
    checked: current.checked + Math.max(0, Math.floor(delta.checked ?? 0)),
    scamsFlagged: current.scamsFlagged + Math.max(0, Math.floor(delta.scamsFlagged ?? 0)),
    hidden: current.hidden + Math.max(0, Math.floor(delta.hidden ?? 0)),
  };
  await browser.storage.local.set({ [MONTHLY_STATS_KEY]: next });
  return next;
}

export async function resetMonthlyStats(now = new Date()): Promise<MonthlyStats> {
  const next = mergeMonthlyStats(undefined, now);
  await browser.storage.local.set({ [MONTHLY_STATS_KEY]: next });
  return next;
}
