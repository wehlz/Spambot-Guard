// @vitest-environment happy-dom
/**
 * Launch audit regressions in the page: leftovers of an earlier script
 * copy, j / k inside shadow-DOM inputs, recycled comment nodes, and the
 * timeline note in the tooltip.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { checkSummaryLines } from '../src/content/ui/details';
import { FOLDED_ATTR, restoreAll, syncCollapsed } from '../src/content/ui/collapse';
import { clearInlineBadges, renderInlineBadges, setBadgeOptions } from '../src/content/ui/inline-badge';
import { resetScan, SCANNED_ATTR, scanPage, setInlineScanOverrides, buildPageData } from '../src/content/ui/scan';
import { shadow } from '../src/content/ui/shadow';
import { clearStaleInstance } from '../src/content/ui/stale';
import { removeSummary, renderSummary, SUMMARY_ID } from '../src/content/ui/summary';
import { annotatePageChecks, runDetection } from '../src/core';
import { BADGE } from './ui-helpers';

afterEach(() => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  removeSummary();
  clearInlineBadges();
  restoreAll();
  setInlineScanOverrides();
  resetScan();
  document.body.innerHTML = '';
});

const YT_COMMENT = (author: string, text: string) =>
  `<ytd-comment-view-model><h3><a id="author-text" href="/@${author}"><span>@${author}</span></a></h3>` +
  `<div id="content"><span id="content-text">${text}</span></div></ytd-comment-view-model>`;

describe('P1 #4: leftovers of an earlier script copy are cleaned at startup', () => {
  it('removes old badges, fold bars, pills and tooltips, unhides folded comments and drops old ids', () => {
    document.body.innerHTML =
      '<div id="c1" data-spambot-guard-scanned="c1"><a class="who">ann</a>' +
      '<sg-badge data-spambot-guard-inline="45"></sg-badge></div>' +
      '<sg-collapsed></sg-collapsed><div id="folded-old" style="display: none !important">old copy, no marker</div>' +
      `<div id="folded-new" ${FOLDED_ATTR} style="display: none !important">marked</div>` +
      '<sg-protection></sg-protection><sg-copy-notice></sg-copy-notice>' +
      '<a id="evidence" data-spambot-guard-evidence style="outline: 2px solid red; outline-offset: 1px">link</a>' +
      '<div id="spambot-guard-badge"></div><div id="spambot-guard-tooltip"></div>';
    clearStaleInstance();
    expect(document.querySelectorAll('sg-badge, sg-collapsed, sg-protection, sg-copy-notice, #spambot-guard-badge, #spambot-guard-tooltip')).toHaveLength(0);
    expect(document.getElementById('folded-old')!.style.display).toBe('');
    expect(document.getElementById('folded-new')!.style.display).toBe('');
    expect(document.querySelector(`[${FOLDED_ATTR}]`)).toBeNull();
    expect(document.querySelector(`[${SCANNED_ATTR}]`)).toBeNull();
    expect(document.querySelector('.who')!.textContent).toBe('ann'); // page content untouched
    expect(document.getElementById('evidence')!.getAttribute('style') ?? '').not.toContain('outline');
  });

  it('folding marks the comment, so a later copy can find it', () => {
    document.body.innerHTML = '<div id="spam">scam</div>';
    const spam = document.getElementById('spam')!;
    syncCollapsed(new Map([[spam, 'Contact handoff']]));
    expect(spam.hasAttribute(FOLDED_ATTR)).toBe(true);
    syncCollapsed(new Map());
    expect(spam.hasAttribute(FOLDED_ATTR)).toBe(false);
  });

  it('a badge drawn by another copy (no shadow root of ours) is replaced, never repainted', () => {
    setBadgeOptions({ showSourceContext: true, density: 'all' });
    document.body.innerHTML = YT_COMMENT('alice', 'Lovely video, thanks for sharing the recipe with us');
    const anchor = document.getElementById('author-text')!;
    const foreign = document.createElement('sg-badge');
    foreign.setAttribute('data-spambot-guard-inline', '45');
    anchor.after(foreign);

    expect(() => renderInlineBadges(buildPageData('youtube'))).not.toThrow();
    const badges = document.querySelectorAll(BADGE);
    expect(badges).toHaveLength(1);
    expect(badges[0]).not.toBe(foreign);
    expect(shadow(badges[0]!)).toBeDefined();
  });
});

describe('P1 #5: j / k never swallowed inside shadow-DOM inputs', () => {
  function armKeys(): void {
    document.body.insertAdjacentHTML('beforeend', '<div id="target"></div>');
    renderSummary({ targets: [document.getElementById('target')!], flagged: 1, authors: 3, subject: null, showSourceContext: true });
    Element.prototype.scrollIntoView = () => {};
    shadow(document.getElementById(SUMMARY_ID)!)!.querySelector<HTMLElement>('.next')!.click();
  }

  it('typing j in an <input> inside an open shadow root (Reddit search) reaches the input', () => {
    const host = document.createElement('faceplate-search-input');
    const input = document.createElement('input');
    host.attachShadow({ mode: 'open' }).append(input);
    document.body.append(host);
    armKeys();

    const event = new KeyboardEvent('keydown', { key: 'j', bubbles: true, composed: true, cancelable: true });
    input.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it('control: j on the page itself still jumps (armed keys are ours)', () => {
    armKeys();
    const event = new KeyboardEvent('keydown', { key: 'j', bubbles: true, composed: true, cancelable: true });
    document.body.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
});

describe('P1 #6: a comment node reused in place is read again', () => {
  it('new author and text in the same elements (YouTube sort switch) → fresh entry', () => {
    document.body.innerHTML = YT_COMMENT('alice', 'First comment text here');
    const [before] = scanPage('youtube');
    expect(before!.data.username).toBe('alice');

    // Polymer-style in-place update: same elements, new text node data.
    (document.querySelector('#author-text span')!.firstChild as Text).data = '@bob';
    document.getElementById('author-text')!.setAttribute('href', '/@bob');
    (document.getElementById('content-text')!.firstChild as Text).data = 'Totally different comment';

    const [after] = scanPage('youtube');
    expect(after!.data.username).toBe('bob');
    expect(after!.data.content).toBe('Totally different comment');
  });

  it('an unchanged comment keeps its cached entry (no re-read per scan)', () => {
    document.body.innerHTML = YT_COMMENT('alice', 'Stable comment');
    const [a] = scanPage('youtube');
    const [b] = scanPage('youtube');
    expect(b).toBe(a);
  });

  it('drawing our badge next to the author does not count as a change', () => {
    setBadgeOptions({ showSourceContext: true, density: 'all' });
    document.body.innerHTML = YT_COMMENT('alice', 'Stable comment with a badge');
    const [a] = scanPage('youtube');
    renderInlineBadges(buildPageData('youtube'));
    expect(document.querySelectorAll(BADGE)).toHaveLength(1);
    const [b] = scanPage('youtube');
    expect(b).toBe(a);
  });
});

describe('P1 #3: hotfix rules are only a fallback', () => {
  const OLD_REDDIT = '<div class="comment"><a class="author">bob</a><div class="usertext-body"><div class="md">hi</div></div></div>';

  it('a matching hotfix rule never overrides built-ins that still find comments', () => {
    document.body.innerHTML = `${OLD_REDDIT}<section class="hot"><b class="u">mallory</b><p class="t">wrong node</p></section>`;
    setInlineScanOverrides([{ root: 'section.hot', username: '.u', content: '.t' }]);
    expect(scanPage('reddit').map((e) => e.data.username)).toEqual(['bob']);
  });

  it('the hotfix rule is used when every built-in rule finds nothing', () => {
    document.body.innerHTML = '<section class="hot"><b class="u">carol</b><p class="t">new layout</p></section>';
    setInlineScanOverrides([{ root: 'section.hot', username: '.u', content: '.t' }]);
    expect(scanPage('reddit').map((e) => e.data.username)).toEqual(['carol']);
  });
});

describe('X timelines: the tooltip says why swarm checks did not run', () => {
  it('annotates "timeline" and explains it', () => {
    const r = runDetection({ username: 'maria_writes', content: 'New post up', platform: 'twitter', url: 'https://x.com/home' });
    const map = new Map([['maria_writes', r]]);
    annotatePageChecks(map, { coordinationEnabled: true, timeline: true });
    const annotated = map.get('maria_writes')!;
    expect(annotated.checkSummary?.coordination).toBe('timeline');
    expect(checkSummaryLines(annotated).join('\n')).toContain('Timeline, not a thread');
  });
});
