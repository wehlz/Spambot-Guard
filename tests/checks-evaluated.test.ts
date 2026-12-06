// @vitest-environment happy-dom
/**
 * "Checks evaluated": clear (✓) tooltips list what was checked and why
 * nothing fired. Explainability only: scores, flags and levels never change.
 * Snapshots carry per-comment contextLabels, never the check summary.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { removeSummary } from '../src/content/ui/summary';
import { buildPageData, type PageScanResult } from '../src/content/ui/scan';
import { renderInlineBadges } from '../src/content/ui/inline-badge';
import { annotatePageChecks, buildSnapshot, runDetection } from '../src/core';
import type { DetectionResult } from '../src/types';
import { BADGE, subjectTip, tooltipText, tooltipEl } from './ui-helpers';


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

/** Scan + annotate + render, exactly as the content script does. */
function render(html: string, coordinationEnabled = true): PageScanResult {
  document.body.innerHTML = html;
  const page = buildPageData('twitter');
  annotatePageChecks(page.map, { coordinationEnabled });
  renderInlineBadges(page);
  return page;
}

function tooltipFor(handle: string): string {
  const header = [...document.querySelectorAll('[data-testid="User-Name"]')].find((h) =>
    h.textContent!.includes(`@${handle}`),
  )!;
  header.querySelector(BADGE)!.dispatchEvent(new Event('mouseenter'));
  const text = tooltipText();
  header.querySelector(BADGE)!.dispatchEvent(new Event('mouseleave'));
  return text;
}

const snapshotScore = (r: DetectionResult) => ({ t: r.trustScore, l: r.suspicionLevel, f: [...r.flags] });

afterEach(() => {
  removeSummary();
  tooltipEl()?.remove();
  document.body.innerHTML = '';
});

describe('check summary (core)', () => {
  it('records signals, links and emphatic phrasing per item', () => {
    expect(runDetection({ username: 'a', content: 'Nice view from the bridge.', platform: 'x', url: 'x' }).checkSummary).toEqual({
      contentSignals: 0,
      links: 0,
      spoofedLinks: 0,
      emphaticFraming: false,
    });
    const linked = runDetection({ username: 'a', content: 'Sources: apnews.com/article/1 and https://www.reuters.com/world/', platform: 'x', url: 'x' });
    expect(linked.checkSummary).toMatchObject({ links: 2, spoofedLinks: 0 });
    const spoof = runDetection({ username: 'a', content: 'see wаshingtonpost.com/x', platform: 'x', url: 'x' });
    expect(spoof.checkSummary).toMatchObject({ links: 1, spoofedLinks: 1 });
  });

  it('page annotation adds author count + coordination status and never changes scores', () => {
    document.body.innerHTML = ['anna_b', 'ben_c', 'cara_d'].map((h) => xTweet(h, `Post by ${h} about the weather`)).join('');
    const page = buildPageData('twitter');
    const before = [...page.map.values()].map(snapshotScore);
    annotatePageChecks(page.map, { coordinationEnabled: true });
    expect([...page.map.values()].map(snapshotScore)).toEqual(before);
    for (const r of page.map.values()) {
      expect(r.checkSummary).toMatchObject({ pageAuthors: 3, coordination: 'checked' });
    }
    annotatePageChecks(page.map, { coordinationEnabled: false });
    expect([...page.map.values()][0]!.checkSummary!.coordination).toBe('off');
  });
});

describe('clear tooltip: "Checks evaluated" lines', () => {
  it('single author, no links', () => {
    render(xTweet('janedoe', 'Watching the launch from the beach today.'));
    const text = tooltipFor('janedoe');
    expect(text).toContain('No scam or bot signals detected');
    expect(text).toContain('CHECKS EVALUATED');
    expect(text).toContain('Scam, contact-handoff & impersonation checks: 0 signals');
    expect(text).toContain('No links in post');
    expect(text).toContain('Single author on page — swarm checks require 3+ accounts');
    expect(text.trim().endsWith('A signal, not a verdict.')).toBe(true);
  });

  it('three authors, one link', () => {
    render(
      xTweet('janedoe', 'Good explainer: https://www.reuters.com/science/launch-2026/') +
        xTweet('bobsmith', 'Great photos from the coast.') +
        xTweet('carol_k', 'Anyone else hear the boom?'),
    );
    const text = tooltipFor('janedoe');
    expect(text).toContain('1 link checked — no spoofed domains');
    expect(text).toContain('Checked across 3 authors — no coordination by this account');
  });

  it('two authors, coordination off in the popup', () => {
    render(xTweet('janedoe', 'Hello there') + xTweet('bobsmith', 'Hi'), true);
    expect(tooltipFor('janedoe')).toContain('Only 2 authors on page — swarm checks require 3+ accounts');
    render(xTweet('janedoe', 'Hello there') + xTweet('bobsmith', 'Hi') + xTweet('carol_k', 'Hey'), false);
    expect(tooltipFor('janedoe')).toContain('Coordination checks are off (popup setting)');
  });

  it('emphatic phrasing on an uncoordinated post is noted, not scored', () => {
    const page = render(xTweet('local_news_fan', '\u{1F6A8} BREAKING: the bridge on 5th street just closed, avoid the area'));
    expect([...page.map.values()][0]!.trustScore).toBe(100);
    expect(tooltipFor('local_news_fan')).toContain('Emphatic/caps phrasing ignored — no multi-account coordination');
  });

  it('flagged badges keep the flag list and get no "Checks evaluated" block', () => {
    render(xTweet('promo4821', 'DM me for the free money method'));
    const text = tooltipFor('promo4821');
    expect(text).toContain('FLAGS');
    expect(text).not.toContain('CHECKS EVALUATED');
  });

  it('the page summary shows the same lines for a clear page author', () => {
    const map = new Map<string, DetectionResult>();
    const primary = runDetection({ username: '@janedoe', content: 'Launch day!', platform: 'twitter', url: 'x' });
    const tip = subjectTip(annotatePageChecks(map, { coordinationEnabled: true }, primary)!);
    expect(tip).toContain('CHECKS EVALUATED');
    expect(tip).toContain('No links in post');
    expect(tip.trim().endsWith('A signal, not a verdict.')).toBe(true);
  });
});

describe('snapshot export', () => {
  it('includes per-comment contextLabels when present, never the check summary', () => {
    const comments = [
      { username: '@RT_com', content: 'Our report.', platform: 'twitter', url: 'https://x.com/a' },
      { username: 'jane_doe', content: 'How they framed it: https://www.rt.com/news/1-x/', platform: 'twitter', url: 'https://x.com/a' },
      { username: 'bob', content: 'No links here.', platform: 'twitter', url: 'https://x.com/a' },
    ];
    const results = new Map(comments.map((c) => [c.username.replace(/^@/, '').toLowerCase(), runDetection(c)]));
    const snap = buildSnapshot({ platform: 'twitter', url: 'https://x.com/a/status/1', comments, results });
    expect(snap.comments[0]!.contextLabels).toEqual([{ kind: 'state-media', label: 'State media', source: '@rt_com', via: 'account' }]);
    expect(snap.comments[1]!.contextLabels).toEqual([{ kind: 'state-media', label: 'State media', source: 'rt.com', via: 'link' }]);
    expect(snap.comments[2]!).not.toHaveProperty('contextLabels');
    expect(JSON.stringify(snap)).not.toContain('checkSummary');
    expect(snap.comments[1]!.score!.trustScore).toBe(100);
  });
});
