/**
 * Popup: settings, this page's counts, snapshot export. Named main.ts (not
 * index.ts) so WXT doesn't treat it as a second popup entrypoint.
 */
import { browser } from 'wxt/browser';
import { configManager } from '../../content/config-manager';
import { isPageSnapshot } from '../../core/snapshot';
import type { ExtensionSettings } from '../../types';
import { DONATION_LINKS } from '../../utils/donations';
import { warn } from '../../utils/logger';
import { MESSAGE, NO_CONTENT_SCRIPT_MESSAGE, type PageStatsResponse } from '../../utils/messages';
import { loadSettings, saveSettings } from '../../utils/settings';
import { copyText, snapshotFilename, triggerDownload } from './export';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const toggles = ['enabled', 'collapseScams', 'showSourceContext', 'coordinatedDetection'] as const;
const SITE_NAMES: Record<string, string> = { youtube: 'YouTube', reddit: 'Reddit', twitter: 'X', tiktok: 'TikTok', steam: 'Steam' };

let settings: ExtensionSettings;
let platform = '';
let prepared: { json: string; filename: string; summary: string } | null = null;
let snapshotError = NO_CONTENT_SCRIPT_MESSAGE;

/** Ask the active tab's content script; undefined when there is none. */
async function askTab<T>(type: string): Promise<T | undefined> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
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
  if (platform) {
    $('site-row').hidden = false;
    $('site-label').textContent = `On ${SITE_NAMES[platform] ?? platform}`;
    $<HTMLInputElement>('site-enabled').checked = !settings.disabledSites.includes(platform);
  }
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
  if (!settings.enabled || settings.disabledSites.includes(platform)) showStats(undefined);
  else setTimeout(() => void loadStats(), 500);
}

function showStats(stats: PageStatsResponse['stats'] | undefined): void {
  $('stat-safe').textContent = stats ? String(stats.safe) : '—';
  $('stat-caution').textContent = stats ? String(stats.caution) : '—';
  $('stat-bot').textContent = stats ? String(stats.bot) : '—';
}

async function loadStats(): Promise<void> {
  const response = await askTab<PageStatsResponse>(MESSAGE.pageStats);
  platform = response?.platform ?? '';
  showStats(response?.stats);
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
  $('config-status').textContent = source === 'built-in' ? 'Selectors: built-in' : `Selector hotfixes: revision ${version}`;
}

function init(): void {
  $('version').textContent = `v${browser.runtime.getManifest().version}`;
  $<HTMLAnchorElement>('sponsor-github').href = DONATION_LINKS.githubSponsors;
  $<HTMLAnchorElement>('buy-coffee').href = DONATION_LINKS.buyMeACoffee;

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
    await configManager.refreshConfig();
    await showConfigStatus();
    button.disabled = false;
  });

  void (async () => {
    settings = await loadSettings();
    render();
    await Promise.all([loadStats(), prepareSnapshot(), showConfigStatus()]);
  })();
}

init();
