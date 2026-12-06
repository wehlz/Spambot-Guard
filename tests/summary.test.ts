// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLEAR_TOOLTIP_TEXT } from '../src/content/ui/details';
import { removeSummary, renderSummary, SUMMARY_ID, type PageSummary } from '../src/content/ui/summary';
import { shadow } from '../src/content/ui/shadow';
import { annotatePageChecks, runDetection } from '../src/core';
import { text, tooltipText } from './ui-helpers';

const pill = () => document.getElementById(SUMMARY_ID);
const inPill = (selector: string) => shadow(pill()!)!.querySelector<HTMLElement>(selector)!;
const hoverPill = () => {
  inPill('.pill').dispatchEvent(new Event('mouseenter'));
  return tooltipText();
};

const clean = () => runDetection({ username: '@AngelInvestGuy', content: 'Lessons from a year of investing.', platform: 'twitter', url: 'x' });

function summary(over: Partial<PageSummary> = {}): PageSummary {
  return { targets: [], flagged: 0, authors: 12, subject: null, showSourceContext: true, ...over };
}

afterEach(() => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); // disarm j / k
  removeSummary();
  document.body.innerHTML = '';
});

describe('page summary pill', () => {
  it('a clean page shows no pill at all', () => {
    renderSummary(summary());
    expect(pill()).toBeNull();
  });

  it('the pill goes away when the last flag clears, and comes back on a new one', () => {
    renderSummary(summary({ flagged: 1 }));
    expect(pill()).not.toBeNull();
    renderSummary(summary());
    expect(pill()).toBeNull();
    renderSummary(summary({ flagged: 2 }));
    expect(text(pill())).toContain('2 flagged');
  });

  it('icons are inline SVG, not emoji or text glyphs', () => {
    renderSummary(summary({ flagged: 1 }));
    expect(text(pill())).not.toMatch(/[🛡️↓×]/u);
    expect(shadow(pill()!)!.querySelectorAll('svg')).toHaveLength(3); // shield, next, close
    expect(inPill('.next').getAttribute('aria-label')).toContain('Next flagged comment');
  });

  it('flagged comments: "3 flagged" + next button, which scrolls to the first one', () => {
    document.body.innerHTML = '<div id="a"></div><div id="b"></div>';
    const [a, b] = [document.getElementById('a')!, document.getElementById('b')!];
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
      scrolled.push(this);
    });
    renderSummary(summary({ flagged: 3, targets: [a, b] }));
    expect(text(pill())).toContain('3 flagged');

    inPill('.next').click();
    expect(scrolled).toEqual([a]);
    // Armed after the first click: j / k walk the list, wrapping around.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k' }));
    expect(scrolled).toEqual([a, b, a, b]);
  });

  it('jumping twice onto the same comment never leaves the ring stuck', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    Element.prototype.scrollIntoView = vi.fn();
    document.body.innerHTML = '<div id="a" style="box-shadow: 1px 1px red"></div>';
    const a = document.getElementById('a')!;
    renderSummary(summary({ flagged: 1, targets: [a] }));
    inPill('.next').click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }));
    expect(a.style.getPropertyValue('box-shadow')).toContain('#fbbf24');
    vi.advanceTimersByTime(2_000);
    vi.useRealTimers();
    expect(a.style.getPropertyValue('box-shadow')).toBe('1px 1px red'); // the page's own value is back
  });

  it('scrolls without animation under prefers-reduced-motion', () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes('reduce'), media: q })) as unknown as typeof window.matchMedia;
    document.body.innerHTML = '<div id="a"></div>';
    renderSummary(summary({ flagged: 1, targets: [document.getElementById('a')!] }));
    inPill('.next').click();
    window.matchMedia = original;
    expect(scroll).toHaveBeenCalledWith({ block: 'center', behavior: 'auto' });
  });

  it('j / k are left to the page until the user asks for them', () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    document.body.innerHTML = '<div id="a"></div>';
    renderSummary(summary({ flagged: 1, targets: [document.getElementById('a')!] }));
    const pageHandler = vi.fn();
    document.body.addEventListener('keydown', pageHandler);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));
    expect(pageHandler).toHaveBeenCalled();
    expect(scroll).not.toHaveBeenCalled();
  });
});

describe('summary tooltip: the page author, never vouched for', () => {
  it('a clean author: "No scam or bot signals detected", no "100", ends with the disclaimer', () => {
    renderSummary(summary({ flagged: 1, subject: clean() }));
    const tip = hoverPill();
    expect(tip).toContain('12 authors checked');
    expect(tip).toContain(CLEAR_TOOLTIP_TEXT);
    expect(tip).not.toMatch(/\b100\b/);
    expect(tip).not.toMatch(/genuine/i);
    expect(tip.trim().endsWith('A signal, not a verdict.')).toBe(true);
  });

  it('page-level coordination shows under ON THIS PAGE without scoring the author', () => {
    renderSummary(summary({ flagged: 1, subject: { ...clean(), flags: ['Page: Reply swarm detected'] } }));
    const tip = hoverPill();
    expect(tip).toContain(CLEAR_TOOLTIP_TEXT);
    expect(tip).toContain('ON THIS PAGE');
    expect(tip).toContain('Reply swarm detected');
    expect(tip).not.toContain('Trust ');
  });

  it('a flagged author shows the score and flags, worded as a likelihood', () => {
    const r = runDetection({ username: 'promo4821', content: 'DM me for the free money method, click here', platform: 'twitter', url: 'x' });
    renderSummary(summary({ flagged: 1, subject: r }));
    const tip = hoverPill();
    expect(tip).toContain(`Trust ${r.trustScore}/100`);
    expect(tip).toContain('FLAGS');
    // Only the hedged category chips ("Bot-like account", "Bot swarm") may say Bot.
    expect(tip).not.toMatch(/\bBot\b(?!-like account| swarm)/);
  });

  it('lists the checks evaluated for a clear author', () => {
    const subject = annotatePageChecks(new Map(), { coordinationEnabled: true }, clean())!;
    renderSummary(summary({ flagged: 1, subject }));
    const tip = hoverPill();
    expect(tip).toContain('CHECKS EVALUATED');
    expect(tip).toContain('No links in post');
  });
});

// Last: dismissal lasts until the page reloads.
describe('dismissing the summary', () => {
  it('closing it hides it for the rest of the page', () => {
    renderSummary(summary({ flagged: 1 }));
    inPill('.close').click();
    expect(pill()).toBeNull();
    renderSummary(summary({ flagged: 2 }));
    expect(pill()).toBeNull();
  });
});
