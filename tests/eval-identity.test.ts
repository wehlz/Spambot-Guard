import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { evalAuthorIdentity, evalCanonicalText } from '../eval/canonical-v1';
import type { PoolRecord } from '../eval/private-data';

afterEach(() => {
  vi.doUnmock('../src/core/scam');
  vi.doUnmock('../src/core/normalize');
  vi.resetModules();
});

describe('frozen eval identity', () => {
  it('pins the v1 identity every persisted label was ingested with', () => {
    expect(evalCanonicalText('It\u2019s  A\u200bOK')).toBe('it\u2019s aok');
    expect(evalCanonicalText('сheck')).toBe('check');
    expect(evalAuthorIdentity('@ Viewer')).toBe('viewer');
    expect(evalAuthorIdentity('@@viewer')).toBe('viewer');
  });

  it('zero-fallback rescoring survives a detection-normalizer change and a merged snapshot', async () => {
    const comments = [
      'It\u2019s a detailed ordinary comment used to identify this page safely.',
      'Another detailed ordinary comment shared by both page snapshots.',
      'A third detailed ordinary comment makes the merge deterministic.',
    ].map((content, index) => ({
      username: `@viewer_${index}`,
      content,
      platform: 'youtube',
      url: 'https://www.youtube.com/watch',
      commentId: `c${index + 1}`,
      threadId: `c${index + 1}`,
    }));

    // Ingest (and label) with the detection normalizers as they are today.
    const dir = mkdtempSync(join(tmpdir(), 'sg-eval-identity-'));
    try {
      const core = await import('../src/core');
      const data = await import('../eval/private-data');
      const { ingest } = await import('../eval/ingest');
      const paths = data.privatePaths(dir);
      const write = (name: string, subject: string) => {
        const snapshot = core.buildSnapshot({
          platform: 'youtube',
          url: 'https://www.youtube.com/watch',
          comments,
          primary: { username: '@creator', content: subject, platform: 'youtube', url: '' },
          now: new Date('2026-12-11T12:00:00Z'),
        });
        mkdirSync(paths.raw, { recursive: true });
        writeFileSync(join(paths.raw, name), JSON.stringify(snapshot));
      };
      write('original.json', 'Original page identity');
      ingest(paths);
      const row = data.readJsonl<PoolRecord>(paths.pool).find((r) => r.text.startsWith('It'))!;
      const labeled = join(dir, 'focused.jsonl');
      writeFileSync(labeled, `${JSON.stringify({ ...row, stratum: 'random', label: 'human', labeledAt: '2026-12-11T12:01:00Z' })}\n`);

      // A later export of the same page whose key sorts first renames the merged thread.
      const salt = data.loadSalt(paths, false);
      let mergedSubject = '';
      for (let index = 0; index < 256 && !mergedSubject; index++) {
        const subject = `Merged page identity ${index}`;
        const key = `t_${data.saltedHash(salt, 'subject', 'youtube', 'creator', evalCanonicalText(subject))}`;
        if (key.localeCompare(row.threadId) < 0) mergedSubject = subject;
      }
      expect(mergedSubject).not.toBe('');
      write('merged.json', mergedSubject);

      // Detection normalization changes: quotes fold, handles gain a prefix.
      vi.resetModules();
      vi.doMock('../src/core/scam', async (importOriginal) => {
        const actual = await importOriginal<typeof import('../src/core/scam')>();
        return { ...actual, normalizeText: (text: string) => actual.normalizeText(text.replace(/\u2019/g, "'")) };
      });
      vi.doMock('../src/core/normalize', async (importOriginal) => {
        const actual = await importOriginal<typeof import('../src/core/normalize')>();
        return { ...actual, normalizeUsername: (raw: string | null | undefined) => `v2:${actual.normalizeUsername(raw)}` };
      });
      const liveCore = await import('../src/core');
      expect(liveCore.normalizeText('It\u2019s')).toBe("it's");
      const liveData = await import('../eval/private-data');
      const { evaluatePrivateDataset } = await import('../eval/private-score');

      const pages = liveData.loadRawPages(paths, salt).pages;
      expect(pages).toHaveLength(1);
      expect(pages[0]!.threadId).not.toBe(row.threadId);
      expect(pages[0]!.threadAliases).toContain(row.threadId);

      const result = evaluatePrivateDataset(labeled, paths);
      expect(result.fromStoredScore).toBe(0);
      expect(result.matchedByCommentOnly).toBe(0);
      expect(result.report.predictions).toHaveLength(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
