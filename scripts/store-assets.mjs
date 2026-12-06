#!/usr/bin/env node
/**
 * Renders the store and GitHub graphics into assets/store/ from
 * assets/icon-512.png, using a locally installed Chrome or Edge in headless
 * mode (no npm dependency). Re-run after changing the icon or the copy:
 *
 *   node scripts/store-assets.mjs            # auto-detects Chrome / Edge
 *   CHROME_PATH=/path/to/chromium node scripts/store-assets.mjs
 *
 * Outputs (never shipped in the extension or the AMO sources zip):
 *   assets/store/edge-logo-300x300.png        Microsoft Edge Add-ons logo
 *   assets/store/promo-small-440x280.png      small promo tile (no browser names)
 *   assets/store/github-social-1280x640.png   GitHub social preview
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'assets', 'store');
const icon = `data:image/png;base64,${readFileSync(join(root, 'assets', 'icon-512.png')).toString('base64')}`;

const CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);
const browser = CANDIDATES.find((p) => existsSync(p));
if (!browser) throw new Error('No Chrome / Edge / Chromium found: set CHROME_PATH');

const FONT = "'Segoe UI', system-ui, -apple-system, 'Helvetica Neue', Arial, sans-serif";
const BG = 'radial-gradient(120% 140% at 0% 0%, #1d2a44 0%, #0d1424 55%, #080c16 100%)';
const ACCENT = '#f5b638';

const page = (width, height, body, background = BG) => `<!doctype html><html><head><meta charset="utf-8"><style>
  html, body { margin: 0; width: ${width}px; height: ${height}px; overflow: hidden; }
  body { background: ${background}; font-family: ${FONT}; color: #f4f6fb; -webkit-font-smoothing: antialiased; }
  .row { display: flex; align-items: center; height: 100%; box-sizing: border-box; }
  .chip { display: inline-block; padding: 6px 14px; border-radius: 999px; border: 1px solid rgba(255,255,255,.16);
          background: rgba(255,255,255,.06); color: #d7dceb; font-weight: 600; }
  b { color: ${ACCENT}; }
</style></head><body>${body}</body></html>`;

const ASSETS = [
  {
    file: 'edge-logo-300x300.png',
    width: 300,
    height: 300,
    html: page(
      300,
      300,
      `<div class="row" style="justify-content:center"><img src="${icon}" width="276" height="276" alt=""></div>`,
      'transparent',
    ),
  },
  {
    file: 'promo-small-440x280.png',
    width: 440,
    height: 280,
    html: page(
      440,
      280,
      `<div class="row" style="padding:0 26px; gap:20px">
        <img src="${icon}" width="138" height="138" alt="">
        <div>
          <div style="font-size:30px; font-weight:800; line-height:1.05; letter-spacing:-.5px">Spambot Guard</div>
          <div style="font-size:17px; font-weight:600; line-height:1.3; margin-top:10px; color:#e6e9f2">
            Flags <b>scam comments</b>, impersonators &amp; bot swarms</div>
          <div style="font-size:13px; line-height:1.4; margin-top:12px; color:#9aa3b8">
            YouTube · Reddit · X · TikTok · Steam<br>100% local · no account · no telemetry</div>
        </div>
      </div>`,
    ),
  },
  {
    file: 'github-social-1280x640.png',
    width: 1280,
    height: 640,
    html: page(
      1280,
      640,
      `<div class="row" style="padding:0 96px; gap:64px">
        <img src="${icon}" width="380" height="380" alt="">
        <div>
          <div style="font-size:84px; font-weight:800; letter-spacing:-1.5px; line-height:1">Spambot Guard</div>
          <div style="font-size:38px; font-weight:600; line-height:1.25; margin-top:26px; color:#e6e9f2">
            Flags <b>crypto-scam comments</b>,<br>creator impersonators &amp; bot swarms.</div>
          <div style="margin-top:34px; display:flex; gap:12px; flex-wrap:wrap; font-size:22px">
            <span class="chip">YouTube</span><span class="chip">Reddit</span><span class="chip">X</span>
            <span class="chip">TikTok</span><span class="chip">Steam</span></div>
          <div style="font-size:24px; margin-top:30px; color:#9aa3b8">100% local · no account · no telemetry · open source</div>
        </div>
      </div>`,
    ),
  },
];

mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'sg-store-'));
try {
  for (const asset of ASSETS) {
    const htmlFile = join(work, asset.file.replace(/\.png$/, '.html'));
    writeFileSync(htmlFile, asset.html);
    const out = join(outDir, asset.file);
    execFileSync(
      browser,
      [
        '--headless=new',
        '--disable-gpu',
        '--hide-scrollbars',
        '--force-device-scale-factor=1',
        `--user-data-dir=${join(work, 'profile')}`,
        '--default-background-color=00000000',
        `--window-size=${asset.width},${asset.height}`,
        `--screenshot=${out}`,
        pathToFileURL(htmlFile).href,
      ],
      { stdio: 'ignore' },
    );
    if (!existsSync(out)) throw new Error(`${asset.file} was not written`);
    console.log(`wrote assets/store/${asset.file} (${asset.width}×${asset.height})`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
