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
  // Desktop Firefox understands data_collection_permissions from 140, Firefox
  // for Android from 142. Without a gecko_android entry the AMO validator
  // applies this minimum to Android too, so anything below 142 warns.
  strict_min_version: '142.0',
  data_collection_permissions: { required: ['none'] },
};

/** Toolbar and store icons (public/icons). */
const ICONS = {
  16: 'icons/icon-16.png',
  32: 'icons/icon-32.png',
  48: 'icons/icon-48.png',
  128: 'icons/icon-128.png',
};

/** Store / manifest description (Chrome Web Store limit: 132 characters). */
export const EXTENSION_DESCRIPTION =
  'Local-only detector for comment scams, creator impersonators, and coordinated bot swarms—built to avoid flagging real people.';

export default defineConfig({
  manifest: ({ browser }) => ({
    name: 'Spambot Guard',
    // Store listing text: Chrome caps manifest descriptions at 132 characters
    // (tests/compliance.test.ts enforces it).
    description: EXTENSION_DESCRIPTION,
    // version: omitted on purpose — WXT uses package.json "version", the single
    // source of truth (release.yml checks the git tag matches it).
    icons: ICONS,
    // No activeTab: the popup only uses tab.id with tabs.query + tabs.sendMessage
    // to our own content scripts, which need no permission.
    permissions: ['storage'],
    // The five supported platforms only. Keep this narrow: broad host access
    // triggers scary install warnings and slow store review. The hotfix fetch
    // needs no host permission (src/utils/remote-config.ts).
    host_permissions: [
      '*://*.youtube.com/*',
      '*://*.reddit.com/*',
      '*://*.twitter.com/*',
      '*://*.x.com/*',
      '*://*.tiktok.com/*',
      '*://*.steamcommunity.com/*',
      '*://*.steampowered.com/*',
    ],
    // WXT builds src/entrypoints/popup/ → popup.html and adds default_popup.
    // Firefox (MV2) gets browser_action directly: WXT writes the popup into
    // browser_action before converting `action`, so a converted action would
    // lose its default_icon.
    ...(browser === 'firefox'
      ? {
          browser_action: { default_title: 'Spambot Guard', default_icon: ICONS },
          // Desktop only: no gecko_android entry until the extension is tested on
          // Firefox for Android (declaring it lists the add-on there).
          browser_specific_settings: { gecko: GECKO_SETTINGS },
        }
      : { action: { default_title: 'Spambot Guard', default_icon: ICONS } }),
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
      'docs/**',
      'coverage/**',
      '.github/**',
      '**/*.local',
      '.env*',
    ],
    // Dotfiles are skipped by default; the build instructions name the Node
    // version in .nvmrc, so reviewers get it too.
    includeSources: ['.nvmrc'],
  },
});
