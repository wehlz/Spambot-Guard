/**
 * src/core must stay importable from plain Node. This file runs in Vitest's
 * `node` environment (no DOM globals), so the import itself is the test;
 * the source scan catches browser APIs on code paths not exercised here.
 * `npm run compile:core` additionally type-checks core without DOM lib.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as core from '../src/core';

const CORE_DIR = join(__dirname, '..', 'src', 'core');
const FORBIDDEN = [
  /from ['"]wxt/,
  /webextension-polyfill/,
  /\bbrowser\.(runtime|storage|tabs)\b/,
  /\bchrome\.(runtime|storage|tabs)\b/,
  /\bdocument\./,
  /\bwindow\./,
  /\bHTML\w*Element\b/,
  /from ['"]\.\.\/content\//,
];

describe('core boundary', () => {
  it('imports in Node without DOM globals', () => {
    expect(typeof (globalThis as { document?: unknown }).document).toBe('undefined');
    expect(typeof core.runDetection).toBe('function');
    expect(
      core.runDetection({ username: 'a', content: 'hello there', platform: 'youtube', url: 'https://x/' })
        .trustScore,
    ).toBe(100);
  });

  for (const file of readdirSync(CORE_DIR).filter((f) => f.endsWith('.ts'))) {
    it(`${file} uses no browser/DOM APIs`, () => {
      const src = readFileSync(join(CORE_DIR, file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      for (const pattern of FORBIDDEN) expect(src).not.toMatch(pattern);
    });
  }
});
