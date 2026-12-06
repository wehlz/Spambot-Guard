/**
 * Shared remote-config constants and fetch helper.
 *
 * The fetch runs only in the background worker or an extension page (the
 * popup), never in a content script, whose requests count as the host page's.
 *
 * No host permission: raw.githubusercontent.com answers every origin with
 * `Access-Control-Allow-Origin: *`, and this is a CORS "simple" request (GET,
 * no credentials, no custom headers), so there is no preflight and the
 * install screen lists only the five supported sites.
 */

/**
 * The `config` branch holds only config.json, so pushes to `main` never
 * change what installed copies read. See CONTRIBUTING.md for hotfixes.
 */
export const CONFIG_URL =
  'https://raw.githubusercontent.com/wehlz/Spambot-Guard/config/config.json';

export const FETCH_CONFIG_MESSAGE = 'spambotGuard:fetchRemoteConfig';

/** Hard cap on the remote document; a selector config is a few KB. */
const MAX_CONFIG_BYTES = 256 * 1024;
const FETCH_TIMEOUT_MS = 10_000;

export interface FetchConfigRequest {
  type: typeof FETCH_CONFIG_MESSAGE;
}

export interface FetchConfigResponse {
  ok: boolean;
  config?: unknown;
  error?: string;
  /** HTTP status when the server answered with an error (e.g. 404). */
  status?: number;
}

export class RemoteConfigFetchError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'RemoteConfigFetchError';
  }
}

export function isFetchConfigRequest(msg: unknown): msg is FetchConfigRequest {
  return (
    typeof msg === 'object' &&
    msg !== null &&
    (msg as Record<string, unknown>).type === FETCH_CONFIG_MESSAGE
  );
}

/**
 * Direct network fetch of the remote config with a 10s timeout.
 * Only call this from extension-origin contexts (background, popup).
 * Throws RemoteConfigFetchError (with `status` for HTTP errors).
 */
export async function fetchRemoteConfigDirect(): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    let res: Response;
    try {
      res = await fetch(CONFIG_URL, {
        cache: 'no-cache',
        credentials: 'omit',
        // No custom headers: anything beyond the CORS-safelisted ones would
        // trigger a preflight.
        signal: controller.signal,
      });
    } catch (error) {
      throw new RemoteConfigFetchError(
        error instanceof Error && error.name === 'AbortError' ? 'timeout' : 'network error',
      );
    }
    if (!res.ok) throw new RemoteConfigFetchError(`HTTP ${res.status}`, res.status);

    const text = await res.text();
    if (text.length > MAX_CONFIG_BYTES) {
      throw new RemoteConfigFetchError(`config too large (${text.length} bytes)`);
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new RemoteConfigFetchError('config is not valid JSON');
    }
  } finally {
    clearTimeout(timeout);
  }
}
