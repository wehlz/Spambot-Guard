/**
 * Fetches, validates and caches the remote selector hotfixes.
 *
 * Resolution order: fresh cache → remote → stale cache → none. Anything that
 * fails validation (src/core/config.ts) is treated as absent. Failures are
 * quiet and remembered for RETRY_AFTER_FAILURE_MS, so an offline browser or
 * a 404 doesn't refetch on every page load.
 */
import { browser } from 'wxt/browser';
import type { RemoteConfig } from '../types';
import { validateRemoteConfig } from '../core/config';
import {
  FETCH_CONFIG_MESSAGE,
  fetchRemoteConfigDirect,
  type FetchConfigResponse,
} from '../utils/remote-config';

export const CACHE_KEY = 'configCache';
export const FAILURE_KEY = 'configFetchFailure';
const CACHE_DURATION_MS = 24 * 60 * 60 * 1000; // 24 hours
export const RETRY_AFTER_FAILURE_MS = 6 * 60 * 60 * 1000; // 6 hours

export type ConfigSource = 'remote' | 'cache' | 'built-in';

/** No hotfixes: the built-in scan rules alone. */
export const BUILT_IN_CONFIG: RemoteConfig = { version: 'built-in' };

interface ConfigCache {
  config: RemoteConfig;
  lastFetched: number;
}

interface FetchFailure {
  at: number;
  reason: string;
}

export interface ConfigManagerDeps {
  storage: {
    get(key: string): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
  };
  /** Ask the background worker to fetch (CORS-exempt). */
  requestViaBackground(): Promise<FetchConfigResponse | undefined>;
  /** Direct fetch — only valid in extension-origin pages (popup). */
  fetchDirect(): Promise<unknown>;
  /** True in extension pages, false in content scripts. */
  canFetchDirect(): boolean;
  extensionVersion(): string | undefined;
  isValidSelector?(selector: string): boolean;
  now(): number;
}

const defaultDeps: ConfigManagerDeps = {
  storage: {
    get: (key) => browser.storage.local.get(key) as Promise<Record<string, unknown>>,
    set: (items) => browser.storage.local.set(items),
  },
  requestViaBackground: () =>
    browser.runtime.sendMessage({ type: FETCH_CONFIG_MESSAGE }) as Promise<
      FetchConfigResponse | undefined
    >,
  fetchDirect: fetchRemoteConfigDirect,
  canFetchDirect: () =>
    typeof location !== 'undefined' && /^(chrome|moz|safari-web)-extension:$/.test(location.protocol),
  extensionVersion: () => {
    try {
      return browser.runtime.getManifest().version;
    } catch {
      return undefined;
    }
  },
  isValidSelector: (selector) => {
    if (typeof document === 'undefined') return true;
    try {
      document.createDocumentFragment().querySelector(selector);
      return true;
    } catch {
      return false;
    }
  },
  now: () => Date.now(),
};

export class ConfigManager {
  private source: ConfigSource = 'built-in';
  private lastFetched: number | null = null;
  private resolved: Promise<RemoteConfig> | null = null;

  constructor(private readonly deps: ConfigManagerDeps = defaultDeps) {}

  /**
   * Resolved once per page (content script / popup lifetime) and shared by
   * concurrent callers. Never throws.
   */
  getConfig(): Promise<RemoteConfig> {
    this.resolved ??= this.resolve(false);
    return this.resolved;
  }

  /** Popup "Refresh Config": bypasses cache freshness and failure backoff. */
  refreshConfig(): Promise<RemoteConfig> {
    this.resolved = this.resolve(true);
    return this.resolved;
  }

  async getConfigStatus(): Promise<{
    source: ConfigSource;
    version: string;
    lastUpdated: number | null;
  }> {
    const config = await this.getConfig();
    return { source: this.source, version: config.version, lastUpdated: this.lastFetched };
  }

  private validate(raw: unknown): RemoteConfig | null {
    const result = validateRemoteConfig(raw, {
      extensionVersion: this.deps.extensionVersion(),
      isValidSelector: this.deps.isValidSelector,
    });
    return result.ok ? result.config : null;
  }

  private async resolve(force: boolean): Promise<RemoteConfig> {
    try {
      const now = this.deps.now();
      const cache = await this.read<ConfigCache>(CACHE_KEY);
      const cached = cache?.config ? this.validate(cache.config) : null;
      const cacheFresh = cached !== null && now - (cache?.lastFetched ?? 0) < CACHE_DURATION_MS;

      if (cached && cacheFresh && !force) {
        return this.use(cached, 'cache', cache!.lastFetched);
      }

      const failure = await this.read<FetchFailure>(FAILURE_KEY);
      const backingOff = !force && failure !== null && now - failure.at < RETRY_AFTER_FAILURE_MS;

      if (!backingOff) {
        const { config: raw, reason } = await this.fetchRemote();
        const fresh = raw === undefined ? null : this.validate(raw);
        if (fresh) {
          await this.write({
            [CACHE_KEY]: { config: fresh, lastFetched: now } satisfies ConfigCache,
            [FAILURE_KEY]: null,
          });
          return this.use(fresh, 'remote', now);
        }
        await this.write({
          [FAILURE_KEY]: { at: now, reason: reason ?? 'invalid config' } satisfies FetchFailure,
        });
      }

      if (cached) return this.use(cached, 'cache', cache!.lastFetched);
    } catch {
      // storage unavailable: run on the built-ins
    }
    return this.use(BUILT_IN_CONFIG, 'built-in', null);
  }

  private use(config: RemoteConfig, source: ConfigSource, lastFetched: number | null): RemoteConfig {
    this.source = source;
    this.lastFetched = lastFetched;
    return config;
  }

  /** Never throws; `config` undefined means "no usable response". */
  private async fetchRemote(): Promise<{ config?: unknown; reason?: string }> {
    let backgroundAnswered = false;
    try {
      const response = await this.deps.requestViaBackground();
      if (response) {
        backgroundAnswered = true;
        if (response.ok) return { config: response.config };
        return { reason: response.status ? `HTTP ${response.status}` : (response.error ?? 'fetch failed') };
      }
    } catch {
      // No background listener (e.g. popup context during startup)
    }

    // A content script must NOT fetch directly: it would hit the host page's
    // CORS policy and the browser would print an error into the page console.
    if (backgroundAnswered || !this.deps.canFetchDirect()) {
      return { reason: 'background unavailable' };
    }
    try {
      return { config: await this.deps.fetchDirect() };
    } catch (error) {
      return { reason: error instanceof Error ? error.message : String(error) };
    }
  }

  private async read<T>(key: string): Promise<T | null> {
    try {
      const result = await this.deps.storage.get(key);
      return (result[key] as T | undefined) ?? null;
    } catch {
      return null;
    }
  }

  private async write(items: Record<string, unknown>): Promise<void> {
    try {
      await this.deps.storage.set(items);
    } catch {
      // a failed cache write only costs a refetch
    }
  }
}

export const configManager = new ConfigManager();
