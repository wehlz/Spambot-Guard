/**
 * Popup: settings, this page's counts, snapshot export. Named main.ts (not
 * index.ts) so WXT doesn't treat it as a second popup entrypoint.
 */
import { browser } from 'wxt/browser';
import { configManager } from '../../content/config-manager';
import { HIGH_SUSPICION_LABEL } from '../../core/scorer';
import { isPageSnapshot } from '../../core/snapshot';
import { PLATFORMS, PLATFORM_IDS } from '../../platforms';
import type { ExtensionSettings, Platform } from '../../types';
import { getPlatform } from '../../utils/dom-helpers';
import { DONATION_LINKS } from '../../utils/donations';
import { warn } from '../../utils/logger';
import { MESSAGE, NO_CONTENT_SCRIPT_MESSAGE, type PageStatsResponse } from '../../utils/messages';
import { loadSettings, saveSettings, SETTINGS_KEY } from '../../utils/settings';
import {
  clearAccountChoices,
  emptyAccountChoices,
  loadAccountChoices,
  loadMonthlyStats,
  mergeMonthlyStats,
  resetMonthlyStats,
  type AccountChoices,
  type MonthlyStats,
} from '../../utils/local-state';
import { copyText, snapshotFilename, triggerDownload } from './export';
import { pageMetrics } from './metrics';

/**
 * Theme first, before anything renders: a forced Light / Dark is applied
 * before the body is shown (index.html hides it until data-ready), so the
 * popup never flashes the OS theme. 'auto' sets nothing and lets CSS follow
 * the OS.
 */
function applyAppearance(appearance: unknown): void {
  const root = document.documentElement;
  if (appearance === 'light' || appearance === 'dark') root.dataset.theme = appearance;
  else delete root.dataset.theme;
}
const themeReady = (async () => {
  try {
    const stored = await browser.storage.local.get(SETTINGS_KEY);
    applyAppearance((stored[SETTINGS_KEY] as { appearance?: unknown } | undefined)?.appearance);
  } catch {
    // Unreadable storage: stay on the OS theme. The popup is shown either way.
  } finally {
    document.documentElement.dataset.ready = '';
  }
})();

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const toggles = ['enabled', 'collapseScams', 'showSourceContext', 'coordinatedDetection'] as const;
const siteName = (id: string): string => PLATFORMS[id as Platform]?.displayName ?? id;
const supportedNames = PLATFORM_IDS.map((id) => PLATFORMS[id].displayName);
const SUPPORTED = `${supportedNames.slice(0, -1).join(', ')} or ${supportedNames.at(-1)}`;

let settings: ExtensionSettings;
let platform = '';
/**
 * A supported site whose tab didn't answer: it was open before install
 * (Chrome injects on the next load), so it needs one reload.
 */
let needsReload = false;
let prepared: { json: string; filename: string; summary: string } | null = null;
let snapshotError = NO_CONTENT_SCRIPT_MESSAGE;
let stats: PageStatsResponse['stats'] | undefined;
let monthly: MonthlyStats = mergeMonthlyStats(undefined);
let accountChoices: AccountChoices = emptyAccountChoices();

/**
 * The active tab. Without the "tabs" permission its `url` is only filled in
 * on the five supported sites (our host permissions), else undefined.
 */
async function activeTab(): Promise<{ id?: number; url?: string } | undefined> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  return tab;
}

/** Ask the active tab's content script; undefined when there is none. */
async function askTab<T>(type: string): Promise<T | undefined> {
  const tab = await activeTab();
  if (tab?.id === undefined) return undefined;
  try {
    return (await browser.tabs.sendMessage(tab.id, { type })) as T;
  } catch {
    return undefined;
  }
}

function render(): void {
  for (const key of toggles) $<HTMLInputElement>(key).checked = settings[key];
  const badges = settings.showBadges ? settings.badgeDensity : 'off';
  for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="badges"]')) radio.checked = radio.value === badges;
  for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="appearance"]')) radio.checked = radio.value === settings.appearance;
  applyAppearance(settings.appearance);
  const site = siteName(platform);
  const siteOn = !settings.disabledSites.includes(platform);
  if (platform) {
    $('site-row').hidden = false;
    $('site-label').textContent = `On ${site}`;
    $<HTMLInputElement>('site-enabled').checked = siteOn;
  }
  $('site-status').textContent = !settings.enabled
    ? 'Paused everywhere'
    : needsReload
      ? 'Reload this tab to start scanning'
      : !platform
        ? 'Not active on this page'
        : siteOn
          ? `Active on ${site}`
          : `Off on ${site}`;
  renderMetrics();
  renderLocalState();
}

function renderLocalState(): void {
  $('month-checked').textContent = String(monthly.checked);
  $('month-flagged').textContent = String(monthly.scamsFlagged);
  $('month-hidden').textContent = String(monthly.hidden);
  $('account-choice-status').textContent = `${accountChoices.trusted.length} trusted · ${accountChoices.hidden.length} hidden`;
  $<HTMLButtonElement>('clear-trusted').disabled = accountChoices.trusted.length === 0;
  $<HTMLButtonElement>('clear-hidden').disabled = accountChoices.hidden.length === 0;
}

/** Checked / Flagged, or a plain idle line when there is nothing to count. */
function renderMetrics(): void {
  const active = stats && settings.enabled && !settings.disabledSites.includes(platform);
  $('figures').hidden = !active;
  $('stat-reassure').hidden = !active;
  const idle = $('stat-idle');
  idle.hidden = Boolean(active);
  const breakdown = $('stat-breakdown');
  if (!active) {
    breakdown.hidden = true;
    idle.textContent = !settings.enabled
      ? 'Paused. Turn Spambot Guard on to check comments.'
      : needsReload
        ? 'Tabs opened before Spambot Guard was installed need one refresh.'
        : platform
          ? `Off on ${siteName(platform)}. Use the switch above to check this site.`
          : `Open a comment thread on ${SUPPORTED} to see results here.`;
    return;
  }
  const m = pageMetrics(stats!);
  $('stat-checked').textContent = String(m.checked);
  const flagged = $('stat-flagged');
  flagged.textContent = String(m.flagged);
  flagged.dataset.tone = m.tone;
  breakdown.replaceChildren();
  const parts: HTMLElement[] = [];
  if (m.bot > 0) parts.push(span('danger', `${m.bot} ${HIGH_SUSPICION_LABEL.toLowerCase()}`));
  if (m.caution > 0) parts.push(span('caution', `${m.caution} caution`));
  parts.forEach((part, i) => breakdown.append(...(i ? [span('sep', ' · '), part] : [part])));
  breakdown.hidden = parts.length === 0;
}

function span(className: string, text: string): HTMLElement {
  const node = document.createElement('span');
  node.className = className;
  node.textContent = text;
  return node;
}

async function update(patch: Partial<ExtensionSettings>): Promise<void> {
  settings = { ...settings, ...patch };
  render();
  try {
    await saveSettings(settings);
  } catch (error) {
    warn('Failed to save settings:', error);
    settings = await loadSettings();
    render();
  }
  if (settings.enabled && !settings.disabledSites.includes(platform)) setTimeout(() => void loadStats(), 500);
}

async function loadStats(): Promise<void> {
  const response = await askTab<PageStatsResponse>(MESSAGE.pageStats);
  platform = response?.platform ?? '';
  stats = response?.stats;
  needsReload = !response && getPlatform((await activeTab().catch(() => undefined))?.url ?? '') !== 'unknown';
  render();
}

/**
 * Fetched when the popup opens: the download and clipboard write must run
 * inside the click's user-activation window, before any await.
 */
async function prepareSnapshot(): Promise<void> {
  const response = await askTab<{ ok?: boolean; snapshot?: unknown; error?: string }>(MESSAGE.pageSnapshot);
  const status = $('snapshot-status');
  if (!response?.ok || !isPageSnapshot(response.snapshot)) {
    snapshotError = response?.error ?? (response ? 'Snapshot unavailable on this page.' : NO_CONTENT_SCRIPT_MESSAGE);
    status.textContent = snapshotError;
    return;
  }
  const snapshot = response.snapshot;
  prepared = {
    json: JSON.stringify(snapshot, null, 2),
    filename: snapshotFilename(snapshot),
    summary: `${snapshot.comments.length} comment(s) from ${snapshot.host}`,
  };
  $<HTMLButtonElement>('snapshot-btn').disabled = false;
  $<HTMLButtonElement>('snapshot-copy-btn').disabled = false;
  status.textContent = `Ready: ${prepared.summary}.`;
}

async function showConfigStatus(): Promise<void> {
  const { source, version } = await configManager.getConfigStatus();
  $('config-status').textContent = source === 'built-in' ? 'Built-in' : `Hotfix revision ${version}`;
}

function init(): void {
  $('version').textContent = `v${browser.runtime.getManifest().version}`;
  $<HTMLAnchorElement>('sponsor-github').href = DONATION_LINKS.githubSponsors;

  for (const key of toggles) {
    $<HTMLInputElement>(key).addEventListener('change', (e) => void update({ [key]: (e.target as HTMLInputElement).checked }));
  }
  $<HTMLInputElement>('site-enabled').addEventListener('change', (e) => {
    const on = (e.target as HTMLInputElement).checked;
    const others = settings.disabledSites.filter((s) => s !== platform);
    void update({ disabledSites: on ? others : [...others, platform] });
  });
  for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="badges"]')) {
    radio.addEventListener('change', () => {
      void update(radio.value === 'off' ? { showBadges: false } : { showBadges: true, badgeDensity: radio.value as 'flagged' | 'all' });
    });
  }
  for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="appearance"]')) {
    radio.addEventListener('change', () => void update({ appearance: radio.value as ExtensionSettings['appearance'] }));
  }

  const status = $('snapshot-status');
  $('snapshot-btn').addEventListener('click', () => {
    if (!prepared) return void (status.textContent = snapshotError);
    try {
      triggerDownload(prepared.json, prepared.filename);
      status.textContent = `Saving ${prepared.summary}… (if nothing happens, use Copy)`;
    } catch (error) {
      status.textContent = `Download failed: ${(error as Error).message}. Use Copy.`;
    }
  });
  $('snapshot-copy-btn').addEventListener('click', () => {
    if (!prepared) return void (status.textContent = snapshotError);
    const { summary } = prepared;
    copyText(prepared.json).then(
      () => (status.textContent = `Copied ${summary} to the clipboard.`),
      (error: Error) => (status.textContent = error.message),
    );
  });
  $('refresh-btn').addEventListener('click', async () => {
    const button = $<HTMLButtonElement>('refresh-btn');
    button.disabled = true;
    try {
      await configManager.refreshConfig();
      await showConfigStatus();
    } catch (error) {
      warn('Selector refresh failed:', error);
    } finally {
      button.disabled = false;
    }
  });
  const updateLocalState = (change: () => Promise<void>) => () =>
    void change().then(renderLocalState, (error) => warn('Failed to update local data:', error));
  $('monthly-reset').addEventListener('click', updateLocalState(async () => {
    monthly = await resetMonthlyStats();
  }));
  $('clear-trusted').addEventListener('click', updateLocalState(async () => {
    accountChoices = await clearAccountChoices('trusted');
  }));
  $('clear-hidden').addEventListener('click', updateLocalState(async () => {
    accountChoices = await clearAccountChoices('hidden');
  }));

  void (async () => {
    [settings, monthly, accountChoices] = await Promise.all([loadSettings(), loadMonthlyStats(), loadAccountChoices()]);
    await themeReady;
    render();
    await Promise.all([loadStats(), prepareSnapshot(), showConfigStatus()]);
  })().catch((error) => warn('Popup failed to load:', error));
}

init();
