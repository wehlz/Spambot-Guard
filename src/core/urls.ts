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

/**
 * Compact offline allow-list for bare dotted text. It contains every
 * delegated ASCII country-code suffix plus the broadly registrable generic
 * suffixes that occur in public links. Restricted brand TLDs are deliberately
 * omitted: unlike an explicit URL, `word.brand` in prose is not useful link
 * evidence. Source: IANA root-zone list, snapshot 2026-12-11.
 *
 * Explicit http(s), www. and extracted anchor destinations do not depend on
 * this list; their URL context is already unambiguous.
 */
const DELEGATED_TLDS = new Set((
  'ac ad ae af ag ai al am ao aq ar as at au aw ax az ba bb bd be bf bg bh bi bj bm bn bo br bs bt bv bw by bz ' +
  'ca cc cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz de dj dk dm do dz ee eg er es et eu fi fj fk fm fo fr ' +
  'ga gb gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk hm hn hr ht hu id ie il im in io iq ir is it je ' +
  'jm jo jp ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly ma mc md me mg mh mk ml mm mn mo ' +
  'mp mq mr ms mt mu mv mw mx my mz na nc ne nf ng ni nl no np nr nu nz om pa pe pf pg ph pk pl pm pn pr ps pt ' +
  'pw py qa re ro rs ru rw sa sb sc sd se sg sh si sj sk sl sm sn so sr ss st su sv sx sy sz tc td tf tg th tj ' +
  'tk tl tm tn to tr tt tv tw tz ua ug uk us uy uz va vc ve vg vi vn vu wf ws ye yt za zm zw ' +
  'academy agency app art asia biz blog bot buzz cafe camera camp capital cards care careers cash casino center chat ' +
  'city claims click cloud club codes college com community company contact cool courses credit date dev digital ' +
  'directory dog domains download earth edu email energy engineer engineering exchange expert exposed fail family ' +
  'fan finance financial fit flowers foo food forex forum foundation free fun fund fyi gallery game games gift gifts ' +
  'global gold golf gov graphics group guide guru health help host hosting house how icu info ink institute int ' +
  'international investments jobs life link live loan loans lol ltd market marketing markets me media mobi money ' +
  'monster name net network news online org page party pay pet photo photography photos pics pictures place pro promo ' +
  'properties pub racing realty repair report rest review reviews rip rocks run sale school science search services ' +
  'shop shopping site social software solutions space store stream studio study style support systems team tech ' +
  'technology tel tips today tools top trade trading training travel trust university uno vacations ventures vet ' +
  'video vip vote watch webcam website wiki win wine work works world wtf xxx xyz yoga zone ' +
  'xn--11b4c3d xn--1ck2e1b xn--1qqw23a xn--2scrj9c xn--30rr7y xn--3bst00m xn--3ds443g xn--3e0b707e ' +
  'xn--3hcrj9c xn--3pxu8k xn--42c2d9a xn--45br5cyl xn--45brj9c xn--45q11c xn--4dbrk0ce xn--4gbrim ' +
  'xn--54b7fta0cc xn--55qw42g xn--55qx5d xn--5su34j936bgsg xn--5tzm5g xn--6frz82g xn--6qq986b3xl ' +
  'xn--80adxhks xn--80ao21a xn--80aqecdr1a xn--80asehdb xn--80aswg xn--8y0a063a xn--90a3ac xn--90ae ' +
  'xn--90ais xn--9dbq2a xn--9et52u xn--9krt00a xn--b4w605ferd xn--bck1b9a5dre4c xn--c1avg xn--c2br7g ' +
  'xn--cck2b3b xn--cckwcxetd xn--cg4bki xn--clchc0ea0b2g2a9gcd xn--czr694b xn--czrs0t xn--czru2d ' +
  'xn--d1acj3b xn--d1alf xn--e1a4c xn--eckvdtc9d xn--efvy88h xn--fct429k xn--fhbei xn--fiq228c5hs ' +
  'xn--fiq64b xn--fiqs8s xn--fiqz9s xn--fjq720a xn--flw351e xn--fpcrj9c3d xn--fzc2c9e2c ' +
  'xn--fzys8d69uvgm xn--g2xx48c xn--gckr3f0f xn--gecrj9c xn--gk3at1e xn--h2breg3eve xn--h2brj9c ' +
  'xn--h2brj9c8c xn--hxt814e xn--i1b6b1a6a2e xn--imr513n xn--io0a7i xn--j1aef xn--j1amh xn--j6w193g ' +
  'xn--jlq480n2rg xn--jvr189m xn--kcrx77d1x4a xn--kprw13d xn--kpry57d xn--kput3i xn--l1acc ' +
  'xn--lgbbat1ad8j xn--mgb9awbf xn--mgba3a3ejt xn--mgba3a4f16a xn--mgba7c0bbn0a xn--mgbaam7a8h ' +
  'xn--mgbab2bd xn--mgbah1a3hjkrd xn--mgbai9azgqp6j xn--mgbayh7gpa xn--mgbbh1a xn--mgbbh1a71e ' +
  'xn--mgbc0a9azcg xn--mgbca7dzdo xn--mgbcpq6gpa1a xn--mgberp4a5d4ar xn--mgbgu82a xn--mgbi4ecexp ' +
  'xn--mgbpl2fh xn--mgbt3dhd xn--mgbtx2b xn--mgbx4cd0ab xn--mix891f xn--mk1bu44c xn--mxtq1m ' +
  'xn--ngbc5azd xn--ngbe9e0a xn--ngbrx xn--node xn--nqv7f xn--nqv7fs00ema xn--nyqy26a xn--o3cw4h ' +
  'xn--ogbpf8fl xn--otu796d xn--p1acf xn--p1ai xn--pgbs0dh xn--pssy2u xn--q7ce6a xn--q9jyb4c ' +
  'xn--qcka1pmc xn--qxa6a xn--qxam xn--rhqv96g xn--rovu88b xn--rvc1e0am3e xn--s9brj9c xn--ses554g ' +
  'xn--t60b56a xn--tckwe xn--tiq49xqyj xn--unup4y xn--vermgensberater-ctb xn--vermgensberatung-pwb ' +
  'xn--vhquv xn--vuq861b xn--w4r85el8fhu5dnra xn--w4rs40l xn--wgbh1c xn--wgbl6a xn--xhq521b ' +
  'xn--xkc2al3hye2a xn--xkc2dl3a5ee0h xn--y9a3aq xn--yfro4i67o xn--ygbi2ammx xn--zfr164b'
).split(' '));

export function isDelegatedTld(tld: string): boolean {
  const normalized = tld.toLowerCase();
  // The root-zone list represents IDN suffixes in their ASCII A-label form.
  return DELEGATED_TLDS.has(normalized);
}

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
    const explicit = /^https?:\/\//i.test(m[0]) || /^www\d?\./i.test(host);
    if (!explicit && !isDelegatedTld(tld)) continue;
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

/** Redirectors whose query carries the real destination; unwrapped locally, no request is made. */
export const REDIRECT_WRAPPERS: ReadonlyArray<{ host: RegExp; path: RegExp; params: readonly string[] }> = [
  { host: /(^|\.)youtube\.com$/, path: /^\/redirect/, params: ['q'] },
  { host: /(^|\.)steamcommunity\.com$/, path: /^\/linkfilter/, params: ['url', 'u'] },
  { host: /^out\.reddit\.com$/, path: /^\//, params: ['url'] },
  { host: /(^|\.)google\.[a-z.]+$/, path: /^\/url/, params: ['q', 'url'] },
  { host: /^l\.facebook\.com$/, path: /^\/l\.php/, params: ['u'] },
];

function queryValue(query: string, names: readonly string[]): string | null {
  for (const part of query.split('&')) {
    const [rawName = '', ...rawValue] = part.split('=');
    let name: string;
    let value: string;
    try {
      name = decodeURIComponent(rawName.replace(/\+/g, ' '));
      value = decodeURIComponent(rawValue.join('=').replace(/\+/g, ' '));
    } catch {
      continue;
    }
    if (names.includes(name) && value) return value;
  }
  return null;
}

/** Host after locally unwrapping a known redirect URL (up to three hops). */
export function destinationHost(value: string): string {
  let current = value.trim();
  for (let hop = 0; hop < 3; hop++) {
    const absolute = /^[a-z]+:\/\//i.test(current) ? current : `https://${current}`;
    const parsed = absolute.match(/^https?:\/\/([^/:?#]+)([^?#]*)(?:\?([^#]*))?/i);
    if (!parsed) return '';
    const host = parsed[1]!.toLowerCase().replace(/^(?:www\d?|m|mobile)\./, '');
    const wrapper = REDIRECT_WRAPPERS.find((item) => item.host.test(host) && item.path.test(parsed[2] || '/'));
    if (!wrapper) return host;
    const inner = queryValue(parsed[3] ?? '', wrapper.params);
    if (!inner) return '';
    current = inner;
  }
  return '';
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
