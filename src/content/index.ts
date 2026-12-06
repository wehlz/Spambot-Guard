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
import type { DetectionResult, ExtensionSettings, ExtractedData, PageStats, SupportedPlatform } from '../types';
import { debounce, getPlatform, INJECTED_SELECTOR, isStaleNode } from '../utils/dom-helpers';
import { debug } from '../utils/logger';
import { serialTask } from '../utils/serial-task';
import { loadSettings, mergeSettings } from '../utils/settings';
import { isMessage, MESSAGE, type PageStatsResponse } from '../utils/messages';
import { configManager } from './config-manager';
import { extractSubject } from './subject';
import { placeholderFor, restoreAll, syncCollapsed } from './ui/collapse';
import { isFlagged } from './ui/details';
import { clearInlineBadges, renderInlineBadges, setBadgeOptions } from './ui/inline-badge';
import { disarmKeys, removeSummary, renderSummary } from './ui/summary';
import { clearStaleInstance } from './ui/stale';
import { refreshTheme, setThemePreference, watchTheme } from './ui/theme';
import { invalidateScan, resetScan, scanPage, setInlineScanOverrides, type PageScanResult } from './ui/scan';

type Platform = Exclude<SupportedPlatform, 'unknown'>;

/** The smallest stable element holding every comment; the body until it exists. */
const COMMENTS_AREA: Record<Platform, string> = {
  youtube: 'ytd-comments#comments, ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-comments-section"]',
  reddit: 'shreddit-comment-tree, .commentarea',
  twitter: '[data-testid="primaryColumn"]',
  tiktok: '[class*="CommentListContainer"], [data-e2e="comment-list"]',
  steam: '.commentthread_area, #AppHubContent',
};

const SCAN_DELAY_MS = 300;
const SCAN_MAX_WAIT_MS = 1_500;
const EMPTY_STATS: PageStats = { safe: 0, caution: 0, bot: 0 };

const platform = getPlatform(location.href);
let settings: ExtensionSettings = mergeSettings();
let url = location.href;
let configVersion: string | undefined;

let subjectKey = '';
let primary: DetectionResult | null = null;
let lastPage: PageScanResult | null = null;
let stats: PageStats = EMPTY_STATS;
/** Coordination result for an unchanged batch (rescans that found nothing new). */
let coordination: { batch: string; result: CoordinatedResult } | null = null;

const observer = new MutationObserver(onMutations);
let observed: Element | null = null;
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
 * Watch the comments area of the page on screen, falling back to the body
 * until it exists. Never a hidden cached page's area (YouTube keeps the
 * watch page around while you're on Shorts or Home).
 */
function observeCommentsArea(): void {
  const candidates = document.querySelectorAll(COMMENTS_AREA[platform as Platform]);
  const area = [...candidates].find((el) => !isStaleNode(el, platform)) ?? document.body;
  if (!area || area === observed) return;
  observer.disconnect();
  observer.observe(area, { childList: true, subtree: true, characterData: true });
  observed = area;
}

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

/** The comment's own scam family, for the opt-in collapse. */
function scamFamily(entry: PageScanResult['entries'][number]): string | undefined {
  const flags = detectComment(entry.data).flags;
  return SCAM_FAMILY_FLAGS.find((family) => flags.some((f) => f.startsWith(family)));
}

function render(page: PageScanResult, subject: DetectionResult | null): void {
  const flagged = [...page.map].filter(([, r]) => isFlagged(r));
  const flaggedUsers = new Set(flagged.map(([user]) => user));
  reportFlagged(flaggedUsers.size, flagged.some(([, r]) => r.suspicionLevel === 'high') ? 'high' : 'medium');

  const folds = new Map<HTMLElement, string>();
  if (settings.collapseScams) {
    for (const entry of page.entries) {
      const family = scamFamily(entry);
      if (family) folds.set(entry.root, family);
    }
  }
  syncCollapsed(folds);

  if (!settings.showBadges) {
    removeSummary();
    clearInlineBadges();
    return;
  }
  renderInlineBadges(page);
  // Nothing to summarize on pages without comments (home feeds, search).
  if (page.map.size === 0) return removeSummary();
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
}

const scan = serialTask(async () => {
  if (!activeHere()) return;
  observeCommentsArea();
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

  lastPage = page;
  stats = { safe: 0, caution: 0, bot: 0 };
  for (const r of page.map.values()) {
    if (r.suspicionLevel === 'high') stats.bot += 1;
    else if (r.suspicionLevel === 'medium') stats.caution += 1;
    else stats.safe += 1;
  }

  render(page, display);
  debug(`scan: ${page.comments.length} comments, ${page.map.size} authors, ${(performance.now() - started).toFixed(1)} ms`);
});

/** Forget the previous page and take our UI off it. */
function resetPage(): void {
  subjectKey = '';
  primary = null;
  lastPage = null;
  stats = EMPTY_STATS;
  coordination = null;
  resetScan();
  takeDown();
}

/** Remove everything we drew. */
function takeDown(): void {
  removeSummary();
  clearInlineBadges();
  restoreAll();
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
    observer.disconnect();
    observed = null;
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
  settings = await loadSettings();
  setBadgeOptions({ showSourceContext: settings.showSourceContext, density: settings.badgeDensity });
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
