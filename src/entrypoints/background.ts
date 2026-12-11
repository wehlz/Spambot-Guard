import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/sandbox';
import { addMonthlyStats } from '../utils/local-state';
import { debug, warn } from '../utils/logger';
import { isMessage, MESSAGE } from '../utils/messages';
import { fetchRemoteConfigDirect, isFetchConfigRequest, RemoteConfigFetchError, type FetchConfigResponse } from '../utils/remote-config';
import { mergeSettings, SETTINGS_KEY } from '../utils/settings';

export default defineBackground(() => {
  // Fill in settings an older install lacks, without overwriting the user's.
  browser.runtime.onInstalled.addListener(async () => {
    try {
      const stored = await browser.storage.local.get(SETTINGS_KEY);
      await browser.storage.local.set({ [SETTINGS_KEY]: mergeSettings(stored[SETTINGS_KEY] as never) });
    } catch (error) {
      warn('Failed to seed settings:', error);
    }
  });

  // MV3 has `action`, Firefox's MV2 build has `browserAction`.
  const action = browser.action ?? browser.browserAction;
  // Red only when a high-suspicion account is flagged; amber for caution-only pages (both AA with white text).
  const BADGE_COLORS = { high: '#d92d20', medium: '#b54708' } as const;

  browser.runtime.onMessage.addListener((message: unknown, sender: { tab?: { id?: number } }) => {
    // Flagged accounts on the sender's page → the toolbar icon of that tab.
    if (isMessage(message, MESSAGE.flaggedCount)) {
      const count = Number(message.count) || 0;
      const tabId = sender.tab?.id;
      if (tabId !== undefined) {
        const color = message.level === 'high' ? BADGE_COLORS.high : BADGE_COLORS.medium;
        if (count > 0) action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
        action.setBadgeText({ tabId, text: count > 0 ? String(count) : '' }).catch(() => {});
      }
      return undefined;
    }
    if (isMessage(message, MESSAGE.monthlyStats)) {
      const { checked, scamsFlagged, hidden } = message;
      addMonthlyStats({ checked: Number(checked), scamsFlagged: Number(scamsFlagged), hidden: Number(hidden) }).catch((error) => warn('Failed to update monthly counters:', error));
      return undefined;
    }
    // Content scripts fetch through here: they inherit the host page's CORS
    // policy, the background worker does not.
    if (!isFetchConfigRequest(message)) return undefined;
    return fetchRemoteConfigDirect().then(
      (config): FetchConfigResponse => ({ ok: true, config }),
      (error): FetchConfigResponse => {
        debug('Remote config fetch failed:', error); // expected offline: callers fall back quietly
        return { ok: false, error: String(error), status: error instanceof RemoteConfigFetchError ? error.status : undefined };
      },
    );
  });
});
