import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SHORTS_FILE,
  canonicalRule,
  formatStressSummary,
  parseStressArgs,
  sanitizeExample,
  summarizeShorts,
} from '../eval/stress-shorts';

describe('shorts stress harness', () => {
  it('uses the private local default and accepts --file', () => {
    expect(parseStressArgs([])).toEqual({ file: DEFAULT_SHORTS_FILE });
    expect(parseStressArgs(['--file', 'D:\\private\\comments.jsonl'])).toEqual({
      file: 'D:\\private\\comments.jsonl',
    });
  });

  it('redacts links, domains, emails, handles and terminal controls before truncating', () => {
    const text =
      'Ask @private_handle or jane@example.com at https://evil.example/path?q=secret and mirror.example/other\u001b[31m ' +
      'x'.repeat(250);
    const safe = sanitizeExample(text, 100);
    expect(safe).toContain('[handle]');
    expect(safe).toContain('[email]');
    expect(safe).toContain('[link]');
    expect(safe).not.toMatch(/private_handle|jane@example|evil\.example|mirror\.example|\u001b/);
    expect([...safe].length).toBeLessThanOrEqual(100);
    expect(safe).toMatch(/…$/u);
  });

  it('collapses dynamic flag details to public canonical rule names', () => {
    expect(canonicalRule('Contact handoff (off-platform messaging)')).toBe('Contact handoff');
    expect(canonicalRule('Lookalike domain (private.example)')).toBe('Lookalike domain');
    expect(canonicalRule('Spam phrase: "secret phrase"')).toBe('Spam phrase');
  });

  it('scores text-only comments and prints only sanitized examples', () => {
    const red = 'CLICK HERE FOR FREE MONEY!!!!! link in bio and message me on Telegram @secret_handle';
    const yellow = 'CLICK HERE CLICK HERE CLICK HERE CLICK HERE FREE MONEY';
    const summary = summarizeShorts([red, yellow, 'A thoughtful and ordinary comment about the video.']);
    const output = formatStressSummary(summary);

    expect(summary.total).toBe(3);
    expect(summary.red).toBe(1);
    expect(summary.yellow).toBe(1);
    expect(summary.redExamples).toHaveLength(1);
    expect(summary.yellowExamples).toHaveLength(1);
    expect(output).toContain('Total scored: 3');
    expect(output).toContain('Red: 1 (33.33%)');
    expect(output).toContain('Yellow: 1 (33.33%)');
    expect(output).toContain('[handle]');
    expect(output).not.toContain('@secret_handle');
  });
});
