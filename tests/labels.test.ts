// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { removeSummary } from '../src/content/ui/summary';
import { buildPageData } from '../src/content/ui/scan';
import { renderInlineBadges } from '../src/content/ui/inline-badge';
import { getTrustLabel } from '../src/core/scorer';
import { runDetection } from '../src/core/engine';
import type { DetectionResult } from '../src/types';
import { hover, subjectTip, tooltipText } from './ui-helpers';

function highSuspicion(): DetectionResult {
  const r = runDetection({
    username: 'user12345678',
    // Red needs a scam mechanism, not shape alone. A bio lure is one that
    // isn't a "Likely scam" family, so the headline stays "Likely automated".
    content: 'CLICK HERE FOR FREE MONEY!!!!! link in bio https://a.x https://b.x https://c.x',
    platform: 'youtube',
    url: 'https://www.youtube.com/watch?v=x',
  });
  expect(r.suspicionLevel).toBe('high');
  return r;
}

afterEach(() => {
  removeSummary();
  document.body.innerHTML = '';
});

describe('High-suspicion wording', () => {
  it('the tooltip says "Likely automated", never a bare "Bot", and carries the disclaimer', () => {
    const tip = subjectTip(highSuspicion());
    expect(tip).toContain('Likely automated');
    // Only the hedged category chips ("Bot-like account", "Bot swarm") may say Bot.
    expect(tip).not.toMatch(/\bBot\b(?!-like account| swarm)/);
    expect(tip).toContain('A signal, not a verdict.');
  });

  it('inline tooltip carries the disclaimer', () => {
    document.body.innerHTML = `
      <ytd-comment-thread-renderer>
        <a id="author-text" href="/@user12345678">@user12345678</a>
        <span id="content-text">CLICK HERE FOR FREE MONEY!!!!!</span>
      </ytd-comment-thread-renderer>`;
    expect(renderInlineBadges(buildPageData('youtube'))).toBe(1);

    const badge = document.querySelector('[data-spambot-guard-inline]')!;
    hover(badge);
    expect(tooltipText()).toContain('A signal, not a verdict.');
  });

  it('getTrustLabel uses the softened label', () => {
    expect(getTrustLabel(10)).toBe('Likely automated');
  });
});
