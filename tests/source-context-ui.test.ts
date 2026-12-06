// @vitest-environment happy-dom
/**
 * Source-context pills: neutral "ℹ State media" / "ℹ Satire" next to the
 * badge, explained in the tooltip, switchable in the popup, never a score.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { removeSummary } from '../src/content/ui/summary';
import { buildPageData } from '../src/content/ui/scan';
import { renderInlineBadges, setBadgeOptions } from '../src/content/ui/inline-badge';
import { runDetection, SOURCE_CONTEXT_NOTE } from '../src/core';
import { BADGE, hover, isClearMark, part, subjectTip, text, tooltipText, tooltipEl } from './ui-helpers';

const PILL = '[data-sg-part="context"]';

function xTweet(handle: string, text: string): string {
  return `
    <article data-testid="tweet">
      <div data-testid="User-Name">
        <div><a href="/${handle}"><span>${handle} display</span></a></div>
        <div><a href="/${handle}"><span>@${handle}</span></a></div>
      </div>
      <div data-testid="tweetText">${text}</div>
    </article>`;
}

afterEach(() => {
  setBadgeOptions({ showSourceContext: true, density: 'all' });
  removeSummary();
  tooltipEl()?.remove();
  document.body.innerHTML = '';
});

describe('inline badge', () => {
  it('@RT_com on X: neutral ✓ plus "ℹ State media", no number', () => {
    document.body.innerHTML = xTweet('RT_com', 'Our latest report on the summit.');
    renderInlineBadges(buildPageData('twitter'));
    const badge = document.querySelector<HTMLElement>(BADGE)!;
    expect(badge.getAttribute('data-spambot-guard-inline')).toBe('clear');
    expect(isClearMark(badge)).toBe(true);
    expect(part(badge, 'context')!.textContent).toBe('State media');
    expect(part(badge, 'context')!.querySelector('svg')).not.toBeNull(); // an icon, not an emoji
    expect(text(badge)).not.toMatch(/\b100\b/);
    expect(badge.getAttribute('aria-label')).toContain('source context: State media');
  });

  it('tooltip explains the source, says it does not affect the score, ends with the disclaimer', () => {
    document.body.innerHTML = xTweet('TheOnion', 'Area man has thoughts.');
    renderInlineBadges(buildPageData('twitter'));
    hover(document.querySelector(BADGE)!);
    const text = tooltipText();
    expect(text).toContain('SOURCE CONTEXT');
    expect(text).toContain('The Onion, a satire publication');
    expect(text).toContain(SOURCE_CONTEXT_NOTE);
    expect(text.trim().endsWith('A signal, not a verdict.')).toBe(true);
    expect(text).not.toMatch(/fact|true|false|misinformation/i);
  });

  it('the popup toggle hides and restores the pill in place', () => {
    document.body.innerHTML = xTweet('RT_com', 'Our latest report.');
    renderInlineBadges(buildPageData('twitter'));
    const badge = document.querySelector<HTMLElement>(BADGE)!;
    expect(part(badge, 'context')).not.toBeNull();

    setBadgeOptions({ showSourceContext: false, density: 'all' });
    renderInlineBadges(buildPageData('twitter'));
    expect(document.querySelector(BADGE)).toBe(badge); // updated in place
    expect(part(badge, 'context')).toBeNull();
    expect(isClearMark(badge)).toBe(true);

    setBadgeOptions({ showSourceContext: true, density: 'all' });
    renderInlineBadges(buildPageData('twitter'));
    expect(part(badge, 'context')).not.toBeNull();
  });

  it('accounts without context render exactly as before (no pill)', () => {
    document.body.innerHTML = xTweet('janedoe', 'Watching the launch from the beach.');
    renderInlineBadges(buildPageData('twitter'));
    const badge = document.querySelector<HTMLElement>(BADGE)!;
    expect(part(badge, 'context')).toBeNull();
    expect(text(badge)).toBe('');
    expect(isClearMark(badge)).toBe(true);
  });
});

describe('page author in the summary', () => {
  const rt = () => runDetection({ username: '@RT_com', content: 'Our latest report.', platform: 'twitter', url: 'x' });

  it('@rt_com page author: source context explained, never "100"', () => {
    const tip = subjectTip(rt());
    expect(tip).toContain('SOURCE CONTEXT');
    expect(tip).toContain(SOURCE_CONTEXT_NOTE);
    expect(tip).not.toMatch(/\b100\b/);
    expect(tip.trim().endsWith('A signal, not a verdict.')).toBe(true);
  });

  it('respects the toggle', () => {
    expect(subjectTip(rt(), false)).not.toContain('SOURCE CONTEXT');
  });
});
