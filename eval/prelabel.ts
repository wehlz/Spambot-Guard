/**
 * LLM pre-labeling, so humans review the hard cases instead of grinding
 * through every comment.
 *
 *   npm run eval:prelabel:export   queue.jsonl → prelabel-batches/batch-NNNN.{prompt.md,input.jsonl}
 *   (paste each prompt into the LLM; save its reply as batch-NNNN.output.jsonl)
 *   npm run eval:prelabel:import   *.output.jsonl → prelabels.jsonl, labeled-2026.jsonl, audit-queue.jsonl
 *
 * Blindness rules:
 *  - Batches carry the comment, its thread context and handle traits only:
 *    never the engine's score / flags, the stratum, or model-derived hints.
 *  - Before every export, a gold set of `random`-stratum comments per site is
 *    reserved (gold-reserve.json). Unlabeled gold comments are never exported:
 *    `npm run eval:label -- --gold` labels them blind first. Once a gold
 *    comment has its human_gold label it IS exported (indistinguishable in
 *    the batch) so `npm run eval:kappa` can measure LLM-vs-human agreement.
 *
 * Routing on import (labels: human / scam_bot / uncertain, confidence high / medium / low):
 *  - auto        confidence high AND agrees with the engine (scam_bot ⇔ engine
 *                yellow or red): appended to labeled-2026.jsonl as
 *                labelSource "llm_agreed" (train / val only, never holdout)
 *  - audit       any disagreement, LLM "uncertain", or confidence below high
 *  - spot-check  a deterministic --spot-check share (default 10%) of would-be
 *                auto rows, audited anyway: measures the auto-accept error rate
 *  - reference   the comment already has a human label (gold, for kappa)
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import {
  describeHandle,
  isHumanVerified,
  isMain,
  labelsByCkey,
  parseFlags,
  PLATFORM_NAMES,
  PLATFORMS,
  privatePaths,
  readJsonl,
  seededRandom,
  shuffle,
  writeJsonl,
  type LabeledRecord,
  type LlmConfidence,
  type LlmLabel,
  type PoolRecord,
  type Prelabel,
  type PrivatePaths,
  type QueueRecord,
} from './private-data';
import { splitArgs } from './fetch-common';
import type { SuspicionLevel } from '../src/core/scorer';

// Gold reservation

export const DEFAULT_GOLD_PER_PLATFORM = 55;

export interface GoldReserve {
  perPlatform: number;
  updatedAt: string;
  /** platform → reserved ckeys, in reservation order. */
  ckeys: Record<string, string[]>;
}

export function readGoldReserve(paths: PrivatePaths): GoldReserve | null {
  if (!existsSync(paths.goldReserve)) return null;
  return JSON.parse(readFileSync(paths.goldReserve, 'utf8')) as GoldReserve;
}

export function goldKeys(paths: PrivatePaths): Set<string> {
  return new Set(Object.values(readGoldReserve(paths)?.ckeys ?? {}).flat());
}

export interface GoldResult {
  reserve: GoldReserve;
  /** platform → reserved comments still short of the target (export more threads). */
  shortfall: Record<string, number>;
}

/**
 * Top the gold reserve up to `perPlatform` per site from `random`-stratum
 * queue comments that no one (human or LLM) has seen. Reserved comments stay
 * reserved; ones that left the queue unlabeled are dropped and replaced.
 */
export function ensureGoldReserve(paths: PrivatePaths, perPlatform = DEFAULT_GOLD_PER_PLATFORM, now = new Date()): GoldResult {
  const queue = readJsonl<QueueRecord>(paths.queue);
  const queueByKey = new Map(queue.map((q) => [q.ckey, q]));
  const labels = labelsByCkey(paths.labeled);
  const seenByLlm = new Set([...readPrelabels(paths).keys(), ...exportedKeys(paths)]);
  const prev = readGoldReserve(paths);
  const reserve: GoldReserve = { perPlatform: Math.max(perPlatform, prev?.perPlatform ?? 0), updatedAt: now.toISOString(), ckeys: {} };
  const shortfall: Record<string, number> = {};
  const taken = new Set<string>();
  const goldEligible = (r: Pick<QueueRecord, 'stratum' | 'surface'> | undefined) =>
    !!r && r.stratum === 'random' && (r.surface ?? 'on-surface') === 'on-surface';

  const platforms = [...new Set([...PLATFORMS, ...queue.map((q) => q.platform), ...Object.keys(prev?.ckeys ?? {})])];
  for (const platform of platforms) {
    const kept = (prev?.ckeys[platform] ?? []).filter((k) => {
      const l = labels.get(k);
      const record = l ?? queueByKey.get(k);
      return goldEligible(record) && (l ? l.labelSource === 'human_gold' : true);
    });
    kept.forEach((k) => taken.add(k));
    for (const q of queue) {
      if (kept.length >= reserve.perPlatform) break;
      if (q.platform !== platform || !goldEligible(q)) continue;
      if (taken.has(q.ckey) || labels.has(q.ckey) || seenByLlm.has(q.ckey)) continue;
      kept.push(q.ckey);
      taken.add(q.ckey);
    }
    if (kept.length > 0) reserve.ckeys[platform] = kept;
    if (kept.length < reserve.perPlatform && queue.some((q) => q.platform === platform && goldEligible(q))) {
      shortfall[platform] = reserve.perPlatform - kept.length;
    }
  }
  mkdirSync(paths.dir, { recursive: true });
  writeFileSync(paths.goldReserve, `${JSON.stringify(reserve, null, 2)}\n`);
  return { reserve, shortfall };
}

// Store

export type Route = 'auto' | 'audit' | 'spot-check' | 'reference';
export type AuditReason = 'disagree' | 'llm-uncertain' | 'low-confidence' | 'spot-check';

export interface PrelabelEntry extends Prelabel {
  route: Route;
  auditReason?: AuditReason;
  /** Engine level used for the agreement check. */
  engineLevel?: SuspicionLevel;
}

export interface AuditRecord extends QueueRecord {
  prelabel: Prelabel;
  auditReason: AuditReason;
}

/** Imported pre-labels, last import per comment winning. */
export function readPrelabels(paths: PrivatePaths): Map<string, PrelabelEntry> {
  const out = new Map<string, PrelabelEntry>();
  for (const r of readJsonl<PrelabelEntry>(paths.prelabels)) out.set(r.ckey, r);
  return out;
}

const BATCH_INPUT = /^batch-(\d{4,})\.input\.jsonl$/;

/** Every comment already sent out in a batch. */
export function exportedKeys(paths: PrivatePaths): Set<string> {
  const out = new Set<string>();
  if (!existsSync(paths.prelabelBatches)) return out;
  for (const name of readdirSync(paths.prelabelBatches)) {
    if (!BATCH_INPUT.test(name)) continue;
    for (const r of readJsonl<{ ckey: string }>(join(paths.prelabelBatches, name))) out.add(r.ckey);
  }
  return out;
}

// Export

export const RUBRIC = `# Spambot Guard comment labeling rubric

You are labeling real public comments from YouTube, X, Reddit, TikTok and Steam
for a scam / bot detector. For EACH item decide who wrote it.

## Labels
- "scam_bot": written to defraud or as part of a spam / bot operation. Examples:
  contact handoffs (telegram, whatsapp, "@handle on IG", phone numbers),
  investment / crypto testimonials naming an advisor ("Mrs X helped me grow 1
  BTC to 5"), payout shills, fake support or "account recovery" offers, wallet
  drainers / "claim your airdrop", fake giveaways ("you won, message …"),
  "check my bio" / adult profile lures, creator impersonation, copy-paste
  promotion, obfuscated spam (s.p.a.c.e.d letters, look-alike characters).
- "human": a real person, INCLUDING people who are rude, angry, off-topic,
  writing in all caps or with lots of emoji, joking, trolling, quoting or
  warning about a scam ("this is a scam, don't message her"), sharing their
  own channel / Discord / game server as a small creator, discussing crypto or
  money honestly, or writing in any language.
- "uncertain": you genuinely cannot tell from what is shown.

## Rules
- Judge the comment text in its context (thread title, the comment it
  replies to). Handle traits are weak evidence: never label "scam_bot" from
  the handle alone.
- Unusual is not a bot. Most comments are human; a wrong "scam_bot" on a real
  person is the worst mistake.
- confidence: "high" only when a careful moderator would agree without
  hesitation; "medium" if probably right; "low" if a coin-flip leaning one way.
- reason: ONE short sentence (under 200 characters) naming the evidence.

## Output format (strict)
Return ONLY JSON Lines: exactly one object per input item, in the same order,
no prose, no code fences, no extra keys:
{"ckey":"<copied from the item>","label":"human|scam_bot|uncertain","confidence":"high|medium|low","reason":"<one sentence>"}
`;

export interface ExportItem {
  ckey: string;
  platform: string;
  isReply: boolean;
  threadTitle?: string;
  parentText?: string;
  handle: string;
  text: string;
}

/** Only what a blind labeler may see: no score, flags, stratum or engine-derived hints. */
export function toExportItem(r: QueueRecord | LabeledRecord): ExportItem {
  return {
    ckey: r.ckey,
    platform: PLATFORM_NAMES[r.platform] ?? r.platform,
    isReply: r.isReply,
    ...(r.threadTitle ? { threadTitle: r.threadTitle } : {}),
    ...(r.parentText ? { parentText: r.parentText } : {}),
    handle: describeHandle(r.handle),
    text: r.text,
  };
}

export interface ExportOptions {
  batchSize: number;
  seed: number;
  /** Stop after this many comments (0 = everything eligible). */
  limit: number;
  goldPerPlatform: number;
}

export const DEFAULT_EXPORT: ExportOptions = { batchSize: 50, seed: 2026, limit: 0, goldPerPlatform: DEFAULT_GOLD_PER_PLATFORM };

export interface ExportResult {
  batches: string[];
  items: number;
  /** Human-gold comments included (blind to the LLM) for the kappa check. */
  goldForKappa: number;
  /** Unlabeled gold comments held back until labeled with --gold. */
  goldWithheld: number;
  gold: GoldResult;
}

export function exportBatches(paths: PrivatePaths, options: ExportOptions = DEFAULT_EXPORT, now = new Date()): ExportResult {
  const queue = readJsonl<QueueRecord>(paths.queue);
  if (queue.length === 0) throw new Error(`${paths.queue} is empty: run \`npm run eval:sample\` first`);
  const gold = ensureGoldReserve(paths, options.goldPerPlatform, now);
  const reserved = goldKeys(paths);
  const labels = labelsByCkey(paths.labeled);
  const done = new Set([...exportedKeys(paths), ...readPrelabels(paths).keys()]);

  const candidates: Array<QueueRecord | LabeledRecord> = [];
  let goldWithheld = 0;
  const seen = new Set<string>();
  for (const q of queue) {
    if (seen.has(q.ckey) || done.has(q.ckey) || labels.has(q.ckey)) continue;
    seen.add(q.ckey);
    if (reserved.has(q.ckey)) {
      goldWithheld++;
      continue;
    }
    candidates.push(q);
  }
  let goldForKappa = 0;
  for (const l of labels.values()) {
    if (l.labelSource !== 'human_gold' || done.has(l.ckey) || seen.has(l.ckey)) continue;
    seen.add(l.ckey);
    candidates.push(l);
    goldForKappa++;
  }

  let picked = shuffle(candidates, seededRandom(options.seed));
  if (options.limit > 0) picked = picked.slice(0, options.limit);
  goldForKappa = picked.filter((r) => 'labelSource' in r && r.labelSource === 'human_gold').length;

  mkdirSync(paths.prelabelBatches, { recursive: true });
  writeFileSync(join(paths.prelabelBatches, 'RUBRIC.md'), RUBRIC);
  let next = 1 + Math.max(0, ...readdirSync(paths.prelabelBatches).map((n) => Number(n.match(BATCH_INPUT)?.[1] ?? 0)));
  const batches: string[] = [];
  for (let i = 0; i < picked.length; i += options.batchSize) {
    const items = picked.slice(i, i + options.batchSize).map(toExportItem);
    const name = `batch-${String(next++).padStart(4, '0')}`;
    writeJsonl(join(paths.prelabelBatches, `${name}.input.jsonl`), items);
    const prompt = [
      RUBRIC,
      `## Items (${items.length}, JSON Lines)`,
      '',
      ...items.map((it) => JSON.stringify(it)),
      '',
      `Reply with exactly ${items.length} JSON lines. Save the reply as ${name}.output.jsonl next to this file.`,
      '',
    ].join('\n');
    writeFileSync(join(paths.prelabelBatches, `${name}.prompt.md`), prompt);
    batches.push(name);
  }
  return { batches, items: picked.length, goldForKappa, goldWithheld, gold };
}

// Import

const LLM_LABELS: readonly LlmLabel[] = ['human', 'scam_bot', 'uncertain'];
const LLM_CONFIDENCE: readonly LlmConfidence[] = ['high', 'medium', 'low'];
const ALLOWED_KEYS = new Set(['ckey', 'label', 'confidence', 'reason']);
export const MAX_REASON_CHARS = 400;

export interface ParsedLines {
  items: Array<Pick<Prelabel, 'ckey' | 'label' | 'confidence' | 'reason'>>;
  errors: string[];
}

/** Strict JSONL validation of one LLM reply. Blank lines and ``` fences are tolerated, nothing else. */
export function parsePrelabelLines(text: string, where: string): ParsedLines {
  const items: ParsedLines['items'] = [];
  const errors: string[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('```')) return;
    const at = `${where}:${i + 1}`;
    let v: Record<string, unknown>;
    try {
      v = JSON.parse(line) as Record<string, unknown>;
    } catch {
      errors.push(`${at}: not JSON`);
      return;
    }
    if (typeof v !== 'object' || v === null || Array.isArray(v)) {
      errors.push(`${at}: not a JSON object`);
      return;
    }
    const bad: string[] = [];
    const extra = Object.keys(v).filter((k) => !ALLOWED_KEYS.has(k));
    if (extra.length) bad.push(`unexpected key(s) ${extra.join(', ')}`);
    if (typeof v.ckey !== 'string' || !v.ckey) bad.push('missing ckey');
    if (!LLM_LABELS.includes(v.label as LlmLabel)) bad.push('label must be human, scam_bot or uncertain');
    if (!LLM_CONFIDENCE.includes(v.confidence as LlmConfidence)) bad.push('confidence must be high, medium or low');
    const reason = typeof v.reason === 'string' ? v.reason.trim() : '';
    if (!reason) bad.push('missing reason');
    else if (reason.length > MAX_REASON_CHARS || /[\r\n]/.test(reason)) bad.push('reason must be one short sentence');
    if (bad.length) {
      errors.push(...bad.map((b) => `${at}: ${b}`));
      return;
    }
    items.push({ ckey: v.ckey as string, label: v.label as LlmLabel, confidence: v.confidence as LlmConfidence, reason });
  });
  return { items, errors };
}

/** Deterministic: the same comment is always (or never) spot-checked, for a given share. */
export function isSpotCheck(ckey: string, share: number): boolean {
  if (share <= 0) return false;
  const h = createHash('sha256').update('spot-check\0').update(ckey).digest().readUInt32BE(0);
  return h / 2 ** 32 < share;
}

/** scam_bot ⇔ the engine shows yellow or red. `uncertain` never agrees. */
export function agreesWithEngine(label: LlmLabel, level: SuspicionLevel): boolean {
  if (label === 'uncertain') return false;
  return (label === 'scam_bot') === (level !== 'low');
}

export function routeFor(label: LlmLabel, confidence: LlmConfidence, level: SuspicionLevel, spotCheck: boolean): { route: Route; auditReason?: AuditReason } {
  if (label === 'uncertain') return { route: 'audit', auditReason: 'llm-uncertain' };
  if (!agreesWithEngine(label, level)) return { route: 'audit', auditReason: 'disagree' };
  if (confidence !== 'high') return { route: 'audit', auditReason: 'low-confidence' };
  if (spotCheck) return { route: 'spot-check', auditReason: 'spot-check' };
  return { route: 'auto' };
}

export interface ImportOptions {
  model?: string;
  /** Share of would-be auto-accepted rows sent to audit anyway (0–1). */
  spotCheck: number;
}

export const DEFAULT_IMPORT: ImportOptions = { spotCheck: 0.1 };

export interface ImportSummary {
  files: string[];
  rejectedFiles: string[];
  errors: string[];
  warnings: string[];
  imported: number;
  routes: Record<Route, number>;
  autoAccepted: number;
  auditQueue: number;
  /** Exported comments with no imported pre-label yet. */
  missing: number;
}

/** Default inputs: every batch-NNNN.output.jsonl in prelabel-batches/. */
export function defaultOutputFiles(paths: PrivatePaths): string[] {
  if (!existsSync(paths.prelabelBatches)) return [];
  return readdirSync(paths.prelabelBatches)
    .filter((n) => /^batch-\d{4,}\.output\.jsonl$/.test(n))
    .sort()
    .map((n) => join(paths.prelabelBatches, n));
}

const AUDIT_ORDER: Record<AuditReason, number> = { disagree: 0, 'llm-uncertain': 1, 'low-confidence': 2, 'spot-check': 3 };

export function importPrelabels(paths: PrivatePaths, files: string[], options: ImportOptions = DEFAULT_IMPORT, now = new Date()): ImportSummary {
  const summary: ImportSummary = {
    files: [],
    rejectedFiles: [],
    errors: [],
    warnings: [],
    imported: 0,
    routes: { auto: 0, audit: 0, 'spot-check': 0, reference: 0 },
    autoAccepted: 0,
    auditQueue: 0,
    missing: 0,
  };
  const queueByKey = new Map(readJsonl<QueueRecord>(paths.queue).map((q) => [q.ckey, q]));
  const poolLevel = new Map(readJsonl<PoolRecord>(paths.pool).map((r) => [r.ckey, r.level]));
  const labels = labelsByCkey(paths.labeled);
  const reserved = goldKeys(paths);
  const prelabels = readPrelabels(paths);
  const exported = exportedKeys(paths);

  for (const file of files) {
    if (!existsSync(file)) {
      summary.errors.push(`${file}: not found`);
      summary.rejectedFiles.push(file);
      continue;
    }
    const { items, errors } = parsePrelabelLines(readFileSync(file, 'utf8'), basename(file));
    // A file with any malformed line is rejected whole: a half-imported batch hides misalignment.
    if (errors.length > 0) {
      summary.errors.push(...errors);
      summary.rejectedFiles.push(file);
      continue;
    }
    summary.files.push(file);
    const batch = basename(file).replace(/\.output\.jsonl$/, '');
    for (const it of items) {
      if (!queueByKey.has(it.ckey) && !labels.has(it.ckey)) {
        summary.warnings.push(`${basename(file)}: unknown ckey ${it.ckey.slice(0, 12)}… (not in queue.jsonl or labels): skipped`);
        continue;
      }
      if (reserved.has(it.ckey) && labels.get(it.ckey)?.labelSource !== 'human_gold') {
        summary.warnings.push(`${basename(file)}: ${it.ckey.slice(0, 12)}… is reserved for blind gold labeling: skipped`);
        continue;
      }
      prelabels.set(it.ckey, { ...it, ...(options.model ? { model: options.model } : {}), batch, importedAt: now.toISOString(), route: 'audit' });
      summary.imported++;
    }
  }

  // Route every pre-label (re-imports re-route consistently).
  const audit: AuditRecord[] = [];
  const accepted: LabeledRecord[] = [];
  for (const [ckey, p] of prelabels) {
    const { route: _r, auditReason: _a, engineLevel: _e, ...plain } = p;
    const label = labels.get(ckey);
    if (label && isHumanVerified(label)) {
      prelabels.set(ckey, { ...plain, route: 'reference' });
      continue;
    }
    const q = queueByKey.get(ckey) ?? label;
    if (!q) continue;
    const level = poolLevel.get(ckey) ?? q.level;
    const routed = routeFor(p.label, p.confidence, level, isSpotCheck(ckey, options.spotCheck));
    prelabels.set(ckey, { ...plain, ...routed, engineLevel: level });
    if (routed.route === 'auto') {
      if (label?.labelSource === 'llm_agreed') continue;
      const { label: _l, labeledAt: _t, labelSource: _s, prelabel: _p, ...queued } = q as LabeledRecord;
      accepted.push({ ...queued, label: p.label === 'scam_bot' ? 'bot' : 'human', labeledAt: now.toISOString(), labelSource: 'llm_agreed', prelabel: plain });
    } else {
      const { label: _l, labeledAt: _t, labelSource: _s, prelabel: _p, ...queued } = q as LabeledRecord;
      audit.push({ ...queued, prelabel: plain, auditReason: routed.auditReason! });
    }
  }

  writeJsonl(paths.prelabels, [...prelabels.values()]);
  if (accepted.length > 0) appendFileSync(paths.labeled, `${accepted.map((r) => JSON.stringify(r)).join('\n')}\n`);
  audit.sort((a, b) => AUDIT_ORDER[a.auditReason] - AUDIT_ORDER[b.auditReason]);
  writeJsonl(paths.auditQueue, audit);

  for (const p of prelabels.values()) summary.routes[p.route]++;
  summary.autoAccepted = accepted.length;
  summary.auditQueue = audit.length;
  summary.missing = [...exported].filter((k) => !prelabels.has(k)).length;
  return summary;
}

export function formatImport(s: ImportSummary, paths: PrivatePaths): string {
  const lines = [
    `Imported ${s.imported} pre-label(s) from ${s.files.length} file(s) → ${paths.prelabels}`,
    '',
    '| Route | Comments |',
    '|---|---:|',
    `| auto-accepted (llm_agreed, train / val only) | ${s.routes.auto} |`,
    `| audit: disagreement / uncertain / low confidence | ${s.routes.audit} |`,
    `| audit: spot-check of the auto-accept rule | ${s.routes['spot-check']} |`,
    `| reference (already human-labeled; kappa only) | ${s.routes.reference} |`,
    '',
    `${s.autoAccepted} new llm_agreed label(s) appended to ${paths.labeled}.`,
    `${s.auditQueue} comment(s) in ${paths.auditQueue}: run \`npm run eval:label -- --audit\`.`,
  ];
  if (s.missing > 0) lines.push(`${s.missing} exported comment(s) have no pre-label yet (batch replies not imported).`);
  if (s.warnings.length) lines.push('', `Warnings (${s.warnings.length}):`, ...s.warnings.slice(0, 20).map((w) => `  - ${w}`));
  if (s.errors.length) {
    lines.push('', `Rejected ${s.rejectedFiles.length} file(s); fix and re-run import:`, ...s.errors.slice(0, 30).map((e) => `  - ${e}`));
    if (s.errors.length > 30) lines.push(`  … and ${s.errors.length - 30} more`);
  }
  return lines.join('\n');
}

function formatExport(r: ExportResult, paths: PrivatePaths): string {
  const lines = [
    r.batches.length
      ? `Exported ${r.items} comment(s) in ${r.batches.length} batch(es) → ${paths.prelabelBatches}`
      : 'Nothing new to export (everything queued is labeled, exported, or reserved for gold).',
    ...(r.batches.length ? [`  ${r.batches[0]} … ${r.batches[r.batches.length - 1]}`] : []),
    `Gold reserve: ${Object.entries(r.gold.reserve.ckeys).map(([p, k]) => `${PLATFORM_NAMES[p] ?? p} ${k.length}`).join(' · ') || 'none'} (target ${r.gold.reserve.perPlatform} per site)`,
    `  ${r.goldWithheld} unlabeled gold comment(s) withheld until \`npm run eval:label -- --gold\`; ${r.goldForKappa} human-gold comment(s) included for kappa.`,
  ];
  const short = Object.entries(r.gold.shortfall);
  if (short.length) lines.push(`  Gold short of target: ${short.map(([p, n]) => `${PLATFORM_NAMES[p] ?? p} ${n}`).join(', ')} (sample more random comments)`);
  if (r.batches.length) {
    lines.push(
      '',
      'Next: paste each batch-NNNN.prompt.md into the LLM and save its reply as batch-NNNN.output.jsonl',
      'in the same folder, then run `npm run eval:prelabel:import`.',
      'The prompts contain real comment text (no handles): use an LLM account you are allowed to send it to.',
    );
  }
  return lines.join('\n');
}

if (isMain(import.meta.url)) {
  try {
    const [command, ...rest] = process.argv.slice(2);
    const known = {
      dir: 'string', 'batch-size': 'number', seed: 'number', limit: 'number', 'gold-per-platform': 'number', model: 'string', 'spot-check': 'number',
    } as const;
    const { flags, positional } = splitArgs(rest, known);
    const f = parseFlags(flags, known);
    const paths = privatePaths(typeof f.dir === 'string' ? f.dir : undefined);
    if (command === 'export') {
      if (positional.length) throw new Error(`unexpected argument(s): ${positional.join(' ')}`);
      const batchSize = (f['batch-size'] as number | undefined) ?? DEFAULT_EXPORT.batchSize;
      if (batchSize < 1) throw new Error('--batch-size must be at least 1');
      const result = exportBatches(paths, {
        batchSize,
        seed: (f.seed as number | undefined) ?? DEFAULT_EXPORT.seed,
        limit: (f.limit as number | undefined) ?? DEFAULT_EXPORT.limit,
        goldPerPlatform: (f['gold-per-platform'] as number | undefined) ?? DEFAULT_EXPORT.goldPerPlatform,
      });
      process.stdout.write(`${formatExport(result, paths)}\n`);
    } else if (command === 'import') {
      const spotCheck = (f['spot-check'] as number | undefined) ?? DEFAULT_IMPORT.spotCheck;
      if (spotCheck < 0 || spotCheck > 1) throw new Error('--spot-check must be between 0 and 1');
      const files = positional.length ? positional : defaultOutputFiles(paths);
      if (files.length === 0) throw new Error(`no batch-NNNN.output.jsonl files in ${paths.prelabelBatches}`);
      const summary = importPrelabels(paths, files, { spotCheck, ...(typeof f.model === 'string' ? { model: f.model } : {}) });
      process.stdout.write(`${formatImport(summary, paths)}\n`);
      if (summary.errors.length) process.exitCode = 1;
    } else {
      throw new Error('usage: tsx eval/prelabel.ts export|import [options]');
    }
  } catch (error) {
    process.stderr.write(`prelabel failed: ${(error as Error).message}\n`);
    process.exit(1);
  }
}
