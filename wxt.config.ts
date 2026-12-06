import { defineConfig } from 'wxt';

/**
 * Firefox add-on settings. Emitted ONLY in Firefox builds (Chrome warns on
 * the unknown key). AMO requires `data_collection_permissions` for new
 * submissions; "none" matches PRIVACY.md: nothing leaves the browser.
 * (WXT 0.19's manifest type predates this key, hence a typed const rather
 * than an inline literal.)
 */
export const GECKO_SETTINGS = {
  // GUID format — permanent per AMO listing, never change after first submission.
  id: '{ff7b830f-11c0-4016-8ab1-62a582ed44d3}',
  // 140 is the first Firefox that understands data_collection_permissions;
  // a lower minimum makes the AMO validator warn about the key.
  strict_min_version: '140.0',
  data_collection_permissions: { required: ['none'] },
};

/** Store / manifest description (Chrome Web Store limit: 132 characters). */
export const EXTENSION_DESCRIPTION =
  'Local-only detector for comment scams, creator impersonators, and coordinated bot swarms—built to avoid flagging real people.';

/** Firefox for Android: data_collection_permissions exists from 142. */
export const GECKO_ANDROID_SETTINGS = { strict_min_version: '142.0' };

export default defineConfig({
  manifest: ({ browser }) => ({
    name: 'Spambot Guard',
    // Store listing text: Chrome caps manifest descriptions at 132 characters
    // (tests/compliance.test.ts enforces it).
    description: EXTENSION_DESCRIPTION,
    // version: omitted on purpose — WXT uses package.json "version", the single
    // source of truth (release.yml checks the git tag matches it).
    icons: {
      16: 'icons/icon-16.png',
      32: 'icons/icon-32.png',
      48: 'icons/icon-48.png',
      128: 'icons/icon-128.png',
    },
    // No activeTab: the popup only uses tab.id with tabs.query + tabs.sendMessage
    // to our own content scripts, which need no permission.
    permissions: ['storage'],
    // Five supported platforms + the remote-config host. Keep this narrow:
    // broad host access triggers scary install warnings and slow store review.
    host_permissions: [
      '*://*.youtube.com/*',
      '*://youtu.be/*',
      '*://*.reddit.com/*',
      '*://*.twitter.com/*',
      '*://*.x.com/*',
      '*://*.tiktok.com/*',
      '*://*.steamcommunity.com/*',
      '*://*.steampowered.com/*',
      'https://raw.githubusercontent.com/*',
    ],
    action: {
      default_title: 'Spambot Guard',
      // WXT builds src/entrypoints/popup/ → popup.html
      default_popup: 'popup.html',
      default_icon: {
        16: 'icons/icon-16.png',
        32: 'icons/icon-32.png',
        48: 'icons/icon-48.png',
        128: 'icons/icon-128.png',
      },
    },
    ...(browser === 'firefox' ? { browser_specific_settings: { gecko: GECKO_SETTINGS, gecko_android: GECKO_ANDROID_SETTINGS } } : {}),
  }),
  browser: 'chrome', // Default target; use `npm run dev:firefox` or `-b firefox` for Firefox
  srcDir: 'src',
  publicDir: '../public', // Project-root public/ (WXT default with srcDir is src/public/)
  outDir: 'dist',
  zip: {
    // The Firefox "sources" zip (uploaded to AMO for review) does NOT honor
    // .gitignore. eval/datasets/private/ holds real usernames and comments
    // from labeled snapshots, so everything not needed to build is excluded.
    excludeSources: [
      'eval/**',
      'analytics/**',
      'tests/**',
      'scripts/**',
      'assets/**',
      'coverage/**',
      '.github/**',
      '**/*.local',
      '.env*',
    ],
  },
});
