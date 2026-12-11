/**
 * Local-only stress test for a large JSONL corpus of YouTube Shorts comments.
 * Input rows are `{ "text": string }`; no corpus content is written to disk.
 */
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { runDetection, SIGNAL_CATALOG, type DetectionResult } from '../src/core';
import { isMain, parseFlags } from './private-data';

export const DEFAULT_SHORTS_FILE = String.raw`C:\Users\zwehl\spambot-eval-private\shorts-50k.jsonl`;

const EXAMPLE_LIMIT = 10;
const EXAMPLE_CHARS = 180;
const TOP_RULES = 15;
const CANONICAL_RULES = SIGNAL_CATALOG.map((signal) => signal.flag).sort((a, b) => b.length - a.length);

export interface StressExample {
  trustScore: number;
  rules: string[];
  text: string;
}

export interface RuleHits {
  rule: string;
  red: number;
  yellow: number;
  total: number;
}

export interface StressSummary {
  file: string;
  total: number;
  red: number;
  yellow: number;
  rules: RuleHits[];
  redExamples: StressExample[];
  yellowExamples: StressExample[];
}

export interface StressArgs {
  file: string;
}

export function parseStressArgs(argv: string[]): StressArgs {
  const flags = parseFlags(argv, { file: 'string' });
  return { file: typeof flags.file === 'string' ? flags.file : DEFAULT_SHORTS_FILE };
}

/** Collapse flag details such as domains, matched phrases and link counts. */
export function canonicalRule(flag: string): string {
  const known = CANONICAL_RULES.find(
    (rule) => flag === rule || flag.startsWith(`${rule} (`) || flag.startsWith(`${rule}:`),
  );
  if (known) return known;
  return flag
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s*(?:\([^)]*\)|:\s*.*)$/u, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 80) || 'Unknown rule';
}

/** Redact identifying/contact text before a private comment can reach stdout. */
export function sanitizeExample(text: string, maxChars = EXAMPLE_CHARS): string {
  const safe = text
    .normalize('NFKC')
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\b[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,63}\b/giu, '[email]')
    .replace(/\b(?:https?:\/\/|www\.)[^\s<>"']+/giu, '[link]')
    .replace(/\b(?:[\p{L}\p{N}-]+\.)+(?:[\p{L}]{2,63}|xn--[a-z0-9-]{2,59})(?:\/[^\s<>"']*)?/giu, '[link]')
    .replace(/@[\p{L}\p{N}\p{M}_.-]+/gu, '[handle]')
    .replace(/\s+/gu, ' ')
    .trim();
  const chars = [...safe];
  return chars.length <= maxChars ? safe : `${chars.slice(0, Math.max(0, maxChars - 1)).join('').trimEnd()}…`;
}

function emptySummary(file: string): StressSummary {
  return { file, total: 0, red: 0, yellow: 0, rules: [], redExamples: [], yellowExamples: [] };
}

function addResult(summary: StressSummary, text: string, result: DetectionResult): void {
  summary.total++;
  const bucket = result.suspicionLevel === 'high' ? 'red' : result.suspicionLevel === 'medium' ? 'yellow' : null;
  if (!bucket) return;

  summary[bucket]++;
  const rules = [...new Set(result.flags.map(canonicalRule))];
  for (const rule of rules) {
    let hit = summary.rules.find((entry) => entry.rule === rule);
    if (!hit) {
      hit = { rule, red: 0, yellow: 0, total: 0 };
      summary.rules.push(hit);
    }
    hit[bucket]++;
    hit.total++;
  }

  const examples = bucket === 'red' ? summary.redExamples : summary.yellowExamples;
  if (examples.length < EXAMPLE_LIMIT) {
    examples.push({ trustScore: result.trustScore, rules: rules.slice(0, 3), text: sanitizeExample(text) });
  }
}

/** Pure helper used by tests; the file runner below uses the same accumulator. */
export function summarizeShorts(texts: Iterable<string>, file = '(memory)'): StressSummary {
  const summary = emptySummary(file);
  for (const text of texts) {
    const result = runDetection({
      username: null,
      content: text,
      platform: 'youtube',
      url: 'https://www.youtube.com/shorts/eval',
    });
    addResult(summary, text, result);
  }
  return finalizeSummary(summary);
}

function finalizeSummary(summary: StressSummary): StressSummary {
  summary.rules.sort((a, b) => b.total - a.total || b.red - a.red || a.rule.localeCompare(b.rule));
  return summary;
}

/** Stream and score every non-empty JSONL row without retaining private comments. */
export async function scoreShortsFile(file: string): Promise<StressSummary> {
  const summary = emptySummary(file);
  const lines = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  let lineNumber = 0;
  for await (const line of lines) {
    lineNumber++;
    if (!line.trim()) continue;
    let row: unknown;
    try {
      row = JSON.parse(line);
    } catch (error) {
      throw new Error(`${file}:${lineNumber}: invalid JSON (${(error as Error).message})`);
    }
    const text = (row as { text?: unknown } | null)?.text;
    if (typeof text !== 'string') throw new Error(`${file}:${lineNumber}: expected a string "text" field`);
    const result = runDetection({
      username: null,
      content: text,
      platform: 'youtube',
      url: 'https://www.youtube.com/shorts/eval',
    });
    addResult(summary, text, result);
  }
  return finalizeSummary(summary);
}

const percent = (count: number, total: number): string => `${(total ? (count / total) * 100 : 0).toFixed(2)}%`;

function exampleLines(title: string, examples: StressExample[]): string[] {
  return [
    `${title} (${examples.length}/${EXAMPLE_LIMIT}):`,
    ...(examples.length
      ? examples.map(
          (example, index) =>
            `  ${index + 1}. [trust ${example.trustScore}; ${example.rules.join(', ') || 'no rule'}] ${example.text}`,
        )
      : ['  (none)']),
  ];
}

export function formatStressSummary(summary: StressSummary): string {
  const top = summary.rules.slice(0, TOP_RULES);
  return [
    'Shorts stress summary',
    'Scope: text-only single-comment scoring; anchor destinations and coordination are not tested.',
    `File: ${summary.file}`,
    `Total scored: ${summary.total.toLocaleString('en-US')}`,
    `Red: ${summary.red.toLocaleString('en-US')} (${percent(summary.red, summary.total)})`,
    `Yellow: ${summary.yellow.toLocaleString('en-US')} (${percent(summary.yellow, summary.total)})`,
    '',
    `Top ${TOP_RULES} rules on red/yellow results:`,
    ...(top.length
      ? top.map(
          (hit, index) =>
            `  ${index + 1}. ${hit.rule}: ${hit.total.toLocaleString('en-US')} (red ${hit.red.toLocaleString('en-US')}, yellow ${hit.yellow.toLocaleString('en-US')})`,
        )
      : ['  (none)']),
    '',
    ...exampleLines('Red examples', summary.redExamples),
    '',
    ...exampleLines('Yellow examples', summary.yellowExamples),
  ].join('\n');
}

if (isMain(import.meta.url)) {
  try {
    const { file } = parseStressArgs(process.argv.slice(2));
    process.stdout.write(`${formatStressSummary(await scoreShortsFile(file))}\n`);
  } catch (error) {
    process.stderr.write(`stress-shorts failed: ${(error as Error).message}\n`);
    process.exitCode = 1;
  }
}
