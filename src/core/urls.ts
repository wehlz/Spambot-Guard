/**
 * URL helpers for comment text: extraction, normalization for coordination
 * (same link across accounts), registrable domains and Punycode decoding.
 * Pure functions, no DOM and no URL API dependency (core runs in plain Node).
 */
import { scanSlice } from './limits';
import { memo } from './memo';

/** Second-level public suffixes we see on news / scam hosts. */
const MULTI_PART_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk',
  'com.au', 'net.au', 'org.au',
  'co.nz', 'co.jp', 'co.in', 'co.za', 'co.kr',
  'com.br', 'com.cn', 'com.mx', 'com.tr', 'com.ar', 'com.sg',
]);

/** Extensions that look like TLDs in prose ("node.js", "notes.txt"). */
const FILE_EXTENSIONS = new Set([
  'js', 'ts', 'py', 'rb', 'txt', 'md', 'pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'exe', 'dll',
  'zip', 'rar', 'json', 'csv', 'mp3', 'mp4', 'mov', 'avi', 'doc', 'docx', 'xls', 'xlsx', 'ppt',
  'html', 'htm', 'php', 'java', 'cpp', 'h', 'sh', 'bat', 'iso', 'dmg', 'apk', 'yml', 'yaml', 'log',
]);

/** Tracking / position parameters that never change what a link points to. */
const TRACKING_PARAM = /^(?:utm_[a-z_]*|fbclid|gclid|si|feature|ref|s|t)$/i;

/**
 * Host-like token with optional scheme, port and path. Letters of any
 * script are allowed in labels so Cyrillic/Greek lookalikes are captured.
 * Anchored at the start of a token: an unanchored match restarted inside
 * every label of "a.a.a.a…", which made long dotted walls quadratic.
 */
const URL_TOKEN =
  /(?<![\p{L}\p{N}.-])(?:https?:\/\/)?((?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+(?:[\p{L}]{2,24}|xn--[a-z0-9-]{2,59}))(?::\d{2,5})?((?:\/[^\s<>"'`)\]}]*)?)/giu;

export interface ExtractedUrl {
  /** Host as written (lowercased, NFKC). */
  host: string;
  /** Host with www./m./mobile. stripped. */
  cleanHost: string;
  /** Normalized link: cleanHost + path, tracking params and trailing slash removed. */
  normalized: string;
  /** True when there is no path (or only "/"). */
  bare: boolean;
}

/** Every URL / bare domain mentioned in `text`, in order. */
const urlsMemo = memo(computeUrls);

/** Shared, read-only result. */
export function extractUrls(text: string | null | undefined): ExtractedUrl[] {
  return text ? urlsMemo(text) : [];
}

function computeUrls(text: string): ExtractedUrl[] {
  const out: ExtractedUrl[] = [];
  const source = scanSlice(text).normalize('NFKC');
  for (const m of source.matchAll(URL_TOKEN)) {
    const host = m[1]!.toLowerCase().replace(/\.$/, '');
    const labels = host.split('.');
    const tld = labels[labels.length - 1]!;
    if (labels.length < 2 || FILE_EXTENSIONS.has(tld)) continue;
    if (labels.slice(0, -1).every((l) => l.length < 2)) continue; // "e.g", "u.s"
    const cleanHost = host.replace(/^(?:www\d?|m|mobile)\./, '');
    const { path, bare } = normalizePath(m[2] ?? '');
    out.push({ host, cleanHost, normalized: `${cleanHost}${path}`, bare });
  }
  return out;
}

function normalizePath(raw: string): { path: string; bare: boolean } {
  const noFragment = raw.split('#')[0] ?? '';
  const [pathPart = '', query = ''] = noFragment.split('?');
  const kept = query
    .split('&')
    .filter((kv) => kv && !TRACKING_PARAM.test(kv.split('=')[0] ?? ''))
    .sort();
  const path = pathPart.replace(/[.,;:!?]+$/, '').replace(/\/+$/, '');
  const full = kept.length > 0 ? `${path}?${kept.join('&')}` : path;
  return { path: full, bare: full === '' };
}

/** "news.bbc.co.uk" → "bbc.co.uk"; "world.reuters.com" → "reuters.com". */
export function registrableDomain(host: string): string {
  const labels = host.toLowerCase().replace(/\.$/, '').split('.');
  if (labels.length <= 2) return labels.join('.');
  const lastTwo = labels.slice(-2).join('.');
  return MULTI_PART_SUFFIXES.has(lastTwo) ? labels.slice(-3).join('.') : lastTwo;
}

/** Split a registrable domain into its name label and public suffix. */
export function splitDomain(registrable: string): { name: string; suffix: string } {
  const i = registrable.indexOf('.');
  return i < 0 ? { name: registrable, suffix: '' } : { name: registrable.slice(0, i), suffix: registrable.slice(i + 1) };
}

/** Host of a page URL ("https://www.youtube.com/watch?v=1" → "youtube.com"). */
export function pageHost(url: string | undefined): string {
  const m = url?.match(/^[a-z]+:\/\/([^/:?#]+)/i);
  return m ? m[1]!.toLowerCase().replace(/^(?:www\d?|m|mobile)\./, '') : '';
}

// Punycode (RFC 3492) decoding

const BASE = 36;
const TMIN = 1;
const TMAX = 26;
const SKEW = 38;
const DAMP = 700;

function adapt(delta: number, numPoints: number, first: boolean): number {
  let d = first ? Math.floor(delta / DAMP) : delta >> 1;
  d += Math.floor(d / numPoints);
  let k = 0;
  while (d > ((BASE - TMIN) * TMAX) >> 1) {
    d = Math.floor(d / (BASE - TMIN));
    k += BASE;
  }
  return k + Math.floor(((BASE - TMIN + 1) * d) / (d + SKEW));
}

function digitOf(cp: number): number {
  if (cp >= 48 && cp < 58) return cp - 22;
  if (cp >= 65 && cp < 91) return cp - 65;
  if (cp >= 97 && cp < 123) return cp - 97;
  return BASE;
}

/** "xn--reutrs-kva" → "reuêtrs". Non-Punycode or malformed labels come back unchanged. */
export function decodePunycodeLabel(label: string): string {
  if (!label.toLowerCase().startsWith('xn--')) return label;
  const input = label.slice(4);
  const out: number[] = [];
  const basic = Math.max(0, input.lastIndexOf('-'));
  for (let j = 0; j < basic; j++) out.push(input.charCodeAt(j));
  let n = 128;
  let bias = 72;
  let i = 0;
  for (let idx = basic > 0 ? basic + 1 : 0; idx < input.length; ) {
    const oldi = i;
    let w = 1;
    for (let k = BASE; ; k += BASE) {
      if (idx >= input.length) return label;
      const d = digitOf(input.charCodeAt(idx++));
      if (d >= BASE) return label;
      i += d * w;
      const t = k <= bias ? TMIN : k >= bias + TMAX ? TMAX : k - bias;
      if (d < t) break;
      w *= BASE - t;
    }
    bias = adapt(i - oldi, out.length + 1, oldi === 0);
    n += Math.floor(i / (out.length + 1));
    i %= out.length + 1;
    if (n > 0x10ffff) return label;
    out.splice(i, 0, n);
    i += 1;
  }
  return String.fromCodePoint(...out);
}

/** Decode every Punycode label of a host. */
export function decodePunycodeHost(host: string): string {
  return host.split('.').map(decodePunycodeLabel).join('.');
}
