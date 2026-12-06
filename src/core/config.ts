/**
 * Strict validation for the remote selector config.
 *
 * The remote JSON controls which DOM nodes every install reads, so it is
 * treated as untrusted input: any structural error rejects the WHOLE
 * document (callers fall back to cache / bundled config), and the result is
 * a sanitized copy containing only known fields. Unknown top-level keys are
 * ignored, so adding fields never breaks older extensions — use
 * `minExtensionVersion` for changes older builds cannot understand.
 */
import type { InlineScanRule, RemoteConfig } from '../types';

export type ConfigValidation =
  | { ok: true; config: RemoteConfig }
  | { ok: false; errors: string[] };

export interface ValidateOptions {
  /** Running extension version; enforces `minExtensionVersion`. */
  extensionVersion?: string;
  /**
   * Optional selector syntax check (the browser passes one backed by
   * querySelector; Node tests can omit it).
   */
  isValidSelector?: (selector: string) => boolean;
}

const MAX_SELECTOR_LENGTH = 1_000;
const MAX_RULES_PER_PLATFORM = 10;
const MAX_FALLBACKS_PER_PLATFORM = 20;
const VERSION_RE = /^\d+(\.\d+){0,3}$/;
const ATTR_RE = /^[a-z][a-z0-9-]{0,63}$/i;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Numeric dotted-version compare: -1, 0, 1. Missing parts count as 0. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

export function validateRemoteConfig(
  raw: unknown,
  options: ValidateOptions = {},
): ConfigValidation {
  const errors: string[] = [];
  const err = (path: string, msg: string) => errors.push(`${path}: ${msg}`);

  const selector = (path: string, v: unknown, required: boolean): string | undefined => {
    if (v === undefined && !required) return undefined;
    if (typeof v !== 'string' || !v.trim()) {
      err(path, 'must be a non-empty string');
      return undefined;
    }
    if (v.length > MAX_SELECTOR_LENGTH) {
      err(path, `longer than ${MAX_SELECTOR_LENGTH} chars`);
      return undefined;
    }
    if (options.isValidSelector && !options.isValidSelector(v)) {
      err(path, `invalid CSS selector "${v.slice(0, 60)}"`);
      return undefined;
    }
    return v;
  };

  if (!isRecord(raw)) return { ok: false, errors: ['config: must be a JSON object'] };

  // version (config revision)
  if (typeof raw.version !== 'string' || !raw.version.trim() || raw.version.length > 50) {
    err('version', 'must be a non-empty string (≤ 50 chars)');
  }

  // minExtensionVersion
  let minExtensionVersion: string | undefined;
  if (raw.minExtensionVersion !== undefined) {
    if (typeof raw.minExtensionVersion !== 'string' || !VERSION_RE.test(raw.minExtensionVersion)) {
      err('minExtensionVersion', 'must be a dotted numeric version like "1.2.0"');
    } else {
      minExtensionVersion = raw.minExtensionVersion;
      if (
        options.extensionVersion &&
        compareVersions(options.extensionVersion, minExtensionVersion) < 0
      ) {
        err(
          'minExtensionVersion',
          `requires extension ${minExtensionVersion}, running ${options.extensionVersion}`,
        );
      }
    }
  }

  // inlineScanRules
  let inlineScanRules: Record<string, InlineScanRule[]> | undefined;
  if (raw.inlineScanRules !== undefined) {
    if (!isRecord(raw.inlineScanRules)) {
      err('inlineScanRules', 'must be an object');
    } else {
      inlineScanRules = {};
      for (const [name, rules] of Object.entries(raw.inlineScanRules)) {
        const at = `inlineScanRules.${name}`;
        if (!Array.isArray(rules) || rules.length === 0 || rules.length > MAX_RULES_PER_PLATFORM) {
          err(at, `must be an array of 1–${MAX_RULES_PER_PLATFORM} rules`);
          continue;
        }
        const out: InlineScanRule[] = [];
        rules.forEach((r: unknown, i) => {
          const rAt = `${at}[${i}]`;
          if (!isRecord(r)) {
            err(rAt, 'must be an object');
            return;
          }
          const root = selector(`${rAt}.root`, r.root, true);
          const username = selector(`${rAt}.username`, r.username, true);
          const content = selector(`${rAt}.content`, r.content, true);
          const timestamp = selector(`${rAt}.timestamp`, r.timestamp, false);
          const authorHeader = selector(`${rAt}.authorHeader`, r.authorHeader, false);
          let usernameAttr: string | undefined;
          if (r.usernameAttr !== undefined) {
            if (typeof r.usernameAttr === 'string' && ATTR_RE.test(r.usernameAttr)) {
              usernameAttr = r.usernameAttr;
            } else {
              err(`${rAt}.usernameAttr`, 'must be a plain attribute name');
            }
          }
          if (r.usernameFromHref !== undefined && typeof r.usernameFromHref !== 'boolean') {
            err(`${rAt}.usernameFromHref`, 'must be a boolean');
          }
          if (root && username && content) {
            out.push({
              root,
              username,
              content,
              ...(timestamp ? { timestamp } : {}),
              ...(authorHeader ? { authorHeader } : {}),
              ...(usernameAttr ? { usernameAttr } : {}),
              ...(r.usernameFromHref === true ? { usernameFromHref: true } : {}),
            });
          }
        });
        inlineScanRules[name] = out;
      }
    }
  }

  // usernameFallbacks
  let usernameFallbacks: Record<string, string[]> | undefined;
  if (raw.usernameFallbacks !== undefined) {
    if (!isRecord(raw.usernameFallbacks)) {
      err('usernameFallbacks', 'must be an object');
    } else {
      usernameFallbacks = {};
      for (const [name, list] of Object.entries(raw.usernameFallbacks)) {
        const at = `usernameFallbacks.${name}`;
        if (!Array.isArray(list) || list.length > MAX_FALLBACKS_PER_PLATFORM) {
          err(at, `must be an array of ≤ ${MAX_FALLBACKS_PER_PLATFORM} selectors`);
          continue;
        }
        usernameFallbacks[name] = list
          .map((s: unknown, i) => selector(`${at}[${i}]`, s, true))
          .filter((s): s is string => s !== undefined);
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    config: {
      version: raw.version as string,
      ...(minExtensionVersion ? { minExtensionVersion } : {}),
      ...(inlineScanRules ? { inlineScanRules } : {}),
      ...(usernameFallbacks ? { usernameFallbacks } : {}),
    },
  };
}
