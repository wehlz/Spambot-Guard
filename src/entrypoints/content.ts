import { defineContentScript } from 'wxt/sandbox';

/**
 * The five supported platforms only: `<all_urls>` would mean the "read and
 * change all your data on all websites" install warning.
 */
export default defineContentScript({
  matches: [
    '*://*.youtube.com/*',
    '*://youtu.be/*',
    '*://*.reddit.com/*',
    '*://*.twitter.com/*',
    '*://*.x.com/*',
    '*://*.tiktok.com/*',
    '*://*.steamcommunity.com/*',
    '*://*.steampowered.com/*',
  ],
  runAt: 'document_idle',
  // Imported lazily: WXT evaluates this file at build time to read the options above.
  main() {
    void import('../content/index');
  },
});
