/**
 * Content script: scans the page's comments, scores them locally and draws
 * the badges. Rescans follow DOM changes in the comments area and SPA
 * navigation; they are debounced, serialized, and skipped in hidden tabs.
 */
import { browser } from 'wxt/browser';
import {
  annotatePageChecks,
  applyCoordination,
  buildSnapshot,
  coordinatePageSteps,
  coordinationApplies,
  normalizeUsername,
  detectComment,
  runDetection,
  SCAM_FAMILY_FLAGS,
  scoreComments,
  type CoordinatedResult,
} from '../core';
import type { DetectionResult, ExtensionSettings, ExtractedData, PageStats, Platform } from '../types';
import { debounce, getPlatform, INJECTED_SELECTOR } from '../utils/dom-helpers';
import { debug } from '../utils/logger';
import { serialTask } from '../utils/serial-task';
import { loadSettings, mergeSettings } from '../utils/settings';
import {
  ACCOUNT_CHOICES_KEY,
  accountKey,
  emptyAccountChoices,
  loadAccountChoices,
  mergeAccountChoices,
  saveAccountChoice,
  type AccountChoice,
  type AccountChoices,
} from '../utils/local-state';
import { isMessage, MESSAGE, type PageStatsResponse } from '../utils/messages';
import { watchCommentsArea } from './comments-area';
import { applyTrustedAccounts, isHiddenAccount } from './account-choices';
import { configManager } from './config-manager';
import { monthlyCounter } from './monthly-counter';
import { extractSubject } from './subject';
import { placeholderFor, restoreAll, syncCollapsed, unreveal, type CollapseInfo } from './ui/collapse';
import { evidenceSummary, isFlagged } from './ui/details';
import { clearInlineBadges, renderInlineBadges, setAccountActionHandler, setBadgeOptions } from './ui/inline-badge';
import { clearProtection, syncProtection } from './ui/protection';
import { disarmKeys, removeSummary, renderSummary } from './ui/summary';
import { clearStaleInstance } from './ui/stale';
import { refreshTheme, setThemePreference, watchTheme } from './ui/theme';
import { invalidateScan, resetScan, scanPage, setInlineScanOverrides, type PageScanResult } from './ui/scan';

const SCAN_DELAY_MS = 300;
const SCAN_MAX_WAIT_MS = 1_500;
const EMPTY_STATS: PageStats = { safe: 0, caution: 0, bot: 0 };

const platform = getPlatform(location.href);
let settings: ExtensionSettings = mergeSettings();
let accountChoices: AccountChoices = emptyAccountChoices();
let url = location.href;
let configVersion: string | undefined;

let subjectKey = '';
let primary: DetectionResult | null = null;
let lastPage: PageScanResult | null = null;
let stats: PageStats = EMPTY_STATS;
/** Coordination result for an unchanged batch (rescans that found nothing new). */
let coordination: { batch: string; result: CoordinatedResult } | null = null;

const scheduleScan = debounce(() => void scan(), SCAN_DELAY_MS, SCAN_MAX_WAIT_MS);
let scanWhenVisible = false;

function schedule(): void {
  if (document.hidden) scanWhenVisible = true;
  else scheduleScan();
}

const isOurs = (node: Node) => node instanceof Element && node.matches(INJECTED_SELECTOR);
const allOurs = (nodes: NodeList) => Array.prototype.every.call(nodes, isOurs);

function onMutations(records: MutationRecord[]): void {
  if (location.href !== url) return onNavigate();
  let relevant = false;
  for (const record of records) {
    // Text edited in place (a recycled comment node getting a new author or
    // text): rescan; the scanner re-reads any entry whose text changed.
    if (record.type === 'characterData') {
      relevant = true;
      continue;
    }
    if (allOurs(record.addedNodes) && allOurs(record.removedNodes)) continue;
    relevant = true;
    invalidateScan([record.target]);
  }
  if (relevant) schedule();
}

/**
 * The comments container on screen, else the body until it is back (never
 * a hidden cached page's container: YouTube keeps the watch page around
 * while you're on Shorts or Home). A container that is removed or hidden
 * mid-page (SPA navigation) rebinds and rescans.
 */
const commentsArea = watchCommentsArea(platform, onMutations, () => schedule());

/** FNV-1a over what coordination reads: equal hashes mean an unchanged batch. */
function batchKey(batch: ExtractedData[]): string {
  let h = 0x811c9dc5;
  for (const d of batch) {
    for (const s of [d.username, d.content, d.timestamp, d.threadId]) {
      const text = s ?? '';
      for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
      h = Math.imul(h ^ 0x1f, 0x01000193);
    }
  }
  return `${batch.length}:${h >>> 0}`;
}

const yieldToMain = () => new Promise<void>((resolve) => setTimeout(resolve));

/** Main-thread budget per slice of first-time scoring. */
const SLICE_MS = 8;
const scored = new WeakSet<ExtractedData>();

const activeHere = () => settings.enabled && !settings.disabledSites.includes(platform);

/** Toolbar badge: the background worker owns the action API. Red only when something is high. */
let reported = '';
function reportFlagged(count: number, level: 'high' | 'medium' = 'medium'): void {
  if (`${count}|${level}` === reported) return;
  reported = `${count}|${level}`;
  browser.runtime.sendMessage({ type: MESSAGE.flaggedCount, count, level }).catch(() => {});
}

/** The account's worst concrete red scam family, including combined-monologue evidence. */
function scamFamily(result: DetectionResult | undefined): string | undefined {
  if (result?.suspicionLevel !== 'high') return undefined;
  return SCAM_FAMILY_FLAGS.find((family) => result.flags.some((flag) => flag.startsWith(family)));
}

/** User choices affect only what this browser displays, never core/eval scoring. */
function applyAccountChoices(page: PageScanResult): PageScanResult {
  const map = applyTrustedAccounts(page.map, accountChoices);
  return map === page.map ? page : { ...page, map };
}

async function chooseAccount(choice: AccountChoice, result: DetectionResult): Promise<void> {
  const key = accountKey(result.data.platform, result.data.username);
  if (!key) return;
  try {
    accountChoices = await saveAccountChoice(key, choice);
    if (choice === 'hide' && lastPage) {
      const user = normalizeUsername(result.data.username);
      unreveal(lastPage.entries.filter((entry) => normalizeUsername(entry.data.username) === user).map((entry) => entry.root));
    }
    void scan();
  } catch (error) {
    debug('Failed to save local account choice:', error);
  }
}

const monthly = monthlyCounter();

function countMonthly(page: PageScanResult, hiddenRoots: Set<HTMLElement>): void {
  const delta = monthly.count(page.entries.map((entry) => ({
    data: entry.data,
    scam: !!scamFamily(page.map.get(normalizeUsername(entry.data.username))),
    hidden: hiddenRoots.has(entry.root),
  })));
  if (delta.checked + delta.scamsFlagged + delta.hidden === 0) return;
  browser.runtime.sendMessage({ type: MESSAGE.monthlyStats, ...delta }).catch(() => {});
}

function render(page: PageScanResult, subject: DetectionResult | null): Set<HTMLElement> {
  const flagged = [...page.map].filter(([, r]) => isFlagged(r));
  const flaggedUsers = new Set(flagged.map(([user]) => user));
  reportFlagged(flaggedUsers.size, flagged.some(([, r]) => r.suspicionLevel === 'high') ? 'high' : 'medium');

  const folds = new Map<HTMLElement, CollapseInfo>();
  for (const entry of page.entries) {
    const result = page.map.get(normalizeUsername(entry.data.username));
    if (!result) continue;
    const hiddenByUser = isHiddenAccount(entry.data, accountChoices);
    const family = settings.collapseScams ? scamFamily(result) : undefined;
    if (!hiddenByUser && !family) continue;
    folds.set(entry.root, {
      reason: hiddenByUser && result.flags.length === 0 ? '' : evidenceSummary(result),
      ...(hiddenByUser ? { label: 'Hidden by you' } : {}),
      trust: () => void chooseAccount('trust', result),
    });
  }
  syncCollapsed(folds);
  syncProtection(page.entries.flatMap((entry) => {
    const result = page.map.get(normalizeUsername(entry.data.username));
    return result ? [{ root: entry.root, result }] : [];
  }));

  if (!settings.showBadges) {
    removeSummary();
    clearInlineBadges();
    return new Set(folds.keys());
  }
  renderInlineBadges(page);
  // Nothing to summarize on pages without comments (home feeds, search).
  if (page.map.size === 0) {
    removeSummary();
    return new Set(folds.keys());
  }
  const targets = page.entries
    .filter((e) => flaggedUsers.has(normalizeUsername(e.data.username)))
    .map((e) => placeholderFor(e.root) ?? e.root);
  renderSummary({
    targets: [...new Set(targets)],
    flagged: flaggedUsers.size,
    authors: page.map.size,
    subject,
    showSourceContext: settings.showSourceContext,
  });
  return new Set(folds.keys());
}

const scan = serialTask(async () => {
  if (!activeHere()) return;
  commentsArea.bind();
  const startedOn = url;
  const started = performance.now();

  const subject = extractSubject[platform as Platform]();
  const key = subject ? `${subject.username}|${subject.content ?? ''}` : '';
  if (key !== subjectKey) {
    subjectKey = key;
    const result = subject && runDetection(subject);
    primary = result && !result.skipped ? result : null;
  }

  // First-time scoring in slices; scoreComments below then reads the cache.
  const entries = scanPage(platform);
  const comments = entries.map((e) => e.data);
  const fresh = comments.filter((c) => !scored.has(c));
  for (let i = 0; i < fresh.length; ) {
    const until = performance.now() + SLICE_MS;
    while (i < fresh.length && performance.now() < until) {
      detectComment(fresh[i]!);
      scored.add(fresh[i++]!);
    }
    if (i < fresh.length) {
      await yieldToMain();
      if (url !== startedOn) return;
    }
  }
  const page: PageScanResult = {
    entries,
    comments,
    batch: primary ? [...comments, primary.data] : comments,
    map: scoreComments(comments, primary),
  };
  let display = primary;
  // X Home / Search / List timelines are feeds of strangers, not a thread.
  const timeline = !coordinationApplies(platform, startedOn);
  if (settings.coordinatedDetection && !timeline && page.batch.length >= 3) {
    const batch = batchKey(page.batch);
    if (coordination?.batch === batch) {
      display = applyCoordination(page.map, coordination.result, primary).displayPrimary;
    } else {
      // One window per task, so a long thread never blocks a frame.
      const steps = coordinatePageSteps(page.map, page.batch, primary);
      let step = steps.next();
      while (!step.done) {
        await yieldToMain();
        if (url !== startedOn) return;
        step = steps.next();
      }
      coordination = { batch, result: step.value.coordinated };
      display = step.value.displayPrimary;
    }
  }
  display = annotatePageChecks(page.map, { coordinationEnabled: settings.coordinatedDetection, timeline }, display);

  // Nothing found: the container may have been swapped while this scan ran.
  if (page.comments.length === 0) commentsArea.bind();

  lastPage = page;
  const displayPage = applyAccountChoices(page);
  stats = { safe: 0, caution: 0, bot: 0 };
  for (const r of displayPage.map.values()) {
    if (r.suspicionLevel === 'high') stats.bot += 1;
    else if (r.suspicionLevel === 'medium') stats.caution += 1;
    else stats.safe += 1;
  }

  const hiddenRoots = render(displayPage, display);
  countMonthly(displayPage, hiddenRoots);
  debug(`scan: ${page.comments.length} comments, ${page.map.size} authors, ${(performance.now() - started).toFixed(1)} ms`);
});

/** Forget the previous page and take our UI off it. */
function resetPage(): void {
  subjectKey = '';
  primary = null;
  lastPage = null;
  stats = EMPTY_STATS;
  coordination = null;
  monthly.reset();
  resetScan();
  takeDown();
}

/** Remove everything we drew. */
function takeDown(): void {
  removeSummary();
  clearInlineBadges();
  restoreAll();
  clearProtection();
  reportFlagged(0);
}

function onNavigate(): void {
  if (location.href === url) return;
  url = location.href;
  // j / k belong to the new page (YouTube seek, X next post) until asked again.
  disarmKeys();
  resetPage();
  refreshTheme();
  schedule();
}

function applySettings(next: ExtensionSettings): void {
  const coordinationChanged = next.coordinatedDetection !== settings.coordinatedDetection;
  settings = next;
  setBadgeOptions({ showSourceContext: settings.showSourceContext, density: settings.badgeDensity });
  if (coordinationChanged) coordination = null;
  if (!activeHere()) {
    stats = EMPTY_STATS;
    takeDown();
    return;
  }
  void scan();
}

/** Sanitized snapshot of the last scan, built only when the popup asks. */
function snapshotResponse(): { ok: boolean; snapshot?: unknown; error?: string } {
  if (!lastPage) return { ok: false, error: 'No scan yet on this page — scroll to load comments and retry.' };
  return {
    ok: true,
    snapshot: buildSnapshot({
      platform,
      url: location.href,
      comments: lastPage.comments,
      primary: primary?.data ?? null,
      results: lastPage.map,
      extensionVersion: browser.runtime.getManifest().version,
      configVersion,
    }),
  };
}

function listen(): void {
  browser.runtime.onMessage.addListener((message: unknown) => {
    if (isMessage(message, MESSAGE.pageStats)) return Promise.resolve<PageStatsResponse>({ ok: true, stats, platform });
    if (isMessage(message, MESSAGE.pageSnapshot)) return Promise.resolve(snapshotResponse());
    return undefined;
  });
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) {
      setThemePreference((changes.settings.newValue as Partial<ExtensionSettings> | undefined)?.appearance);
      applySettings(mergeSettings(changes.settings.newValue as Partial<ExtensionSettings> | undefined));
    } else if (area === 'local' && changes[ACCOUNT_CHOICES_KEY]) {
      accountChoices = mergeAccountChoices(changes[ACCOUNT_CHOICES_KEY]?.newValue);
      if (activeHere()) void scan();
    }
  });

  // SPA navigation, without polling: history events, YouTube's own event,
  // and <title> changes, which every supported site makes on navigation.
  addEventListener('popstate', onNavigate);
  document.addEventListener('yt-navigate-finish', onNavigate);
  new MutationObserver(onNavigate).observe(document.head, { childList: true, subtree: true, characterData: true });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && scanWhenVisible) {
      scanWhenVisible = false;
      scheduleScan();
    }
  });
  addEventListener('pagehide', () => {
    commentsArea.disconnect();
    scheduleScan.cancel();
  });
  // Back/forward cache: the page comes back frozen, our observer gone.
  addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    url = location.href;
    resetPage();
    void scan();
  });
}

async function init(): Promise<void> {
  if (platform === 'unknown') return;
  // An earlier copy of this script (Firefox re-injects on update) may have
  // left badges, folded comments and comment ids behind: start clean.
  clearStaleInstance();
  [settings, accountChoices] = await Promise.all([loadSettings(), loadAccountChoices()]);
  setBadgeOptions({ showSourceContext: settings.showSourceContext, density: settings.badgeDensity });
  setAccountActionHandler((choice, result) => void chooseAccount(choice, result));
  setThemePreference(settings.appearance);
  watchTheme();
  listen();
  void scan();

  // Hotfix rules are off the critical path: built-in rules scan right away.
  const config = await configManager.getConfig();
  configVersion = config.version;
  const rules = config.inlineScanRules?.[platform];
  const fallbacks = config.usernameFallbacks?.[platform];
  if (rules?.length || fallbacks?.length) {
    setInlineScanOverrides(rules, fallbacks);
    void scan();
  }
}

void init();
