// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  copyText,
  MAX_DATA_URI_LENGTH,
  snapshotDataUri,
  snapshotFilename,
  triggerDownload,
} from '../src/entrypoints/popup/export';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

const JSON_TEXT = JSON.stringify({ platform: 'youtube', comments: [{ content: 'héllo 🔥 #1 & 100%' }] });

describe('snapshot download (no "downloads" permission)', () => {
  it('encodes the JSON in a data: URI that round-trips exactly', () => {
    const uri = snapshotDataUri(JSON_TEXT);
    expect(uri.startsWith('data:application/json;charset=utf-8,')).toBe(true);
    expect(decodeURIComponent(uri.slice(uri.indexOf(',') + 1))).toBe(JSON_TEXT);
  });

  it('clicks an <a download> whose href is the data: URI — no Blob URL to outlive the popup', () => {
    const blobSpy = vi.spyOn(URL, 'createObjectURL');
    let clicked: HTMLAnchorElement | null = null;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked = this;
    });

    expect(triggerDownload(JSON_TEXT, 'snap.json')).toBe('data-uri');
    expect(clicked).not.toBeNull();
    expect(clicked!.download).toBe('snap.json');
    expect(clicked!.getAttribute('href')).toBe(snapshotDataUri(JSON_TEXT));
    expect(blobSpy).not.toHaveBeenCalled();
    expect(document.querySelector('a')).toBeNull(); // cleaned up
  });

  it('falls back to a Blob URL only for oversized snapshots', () => {
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const blobSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    expect(triggerDownload('x'.repeat(MAX_DATA_URI_LENGTH + 1), 'big.json')).toBe('blob');
    expect(blobSpy).toHaveBeenCalledOnce();
  });

  it('builds a safe filename', () => {
    expect(snapshotFilename({ platform: 'you/tube', exportedAt: '2026-11-30T12:34:56.789Z' })).toBe(
      'spambot-guard-youtube-2026-11-30T12-34-56.json',
    );
  });
});

describe('Copy JSON fallback', () => {
  it('uses the async Clipboard API when available', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    await expect(copyText(JSON_TEXT, { clipboard: { writeText } } as never)).resolves.toBe('clipboard');
    expect(writeText).toHaveBeenCalledWith(JSON_TEXT);
  });

  it('falls back to execCommand when the Clipboard API rejects', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
    const exec = vi.fn().mockReturnValue(true);
    (document as unknown as { execCommand: unknown }).execCommand = exec;
    await expect(copyText(JSON_TEXT, { clipboard: { writeText } } as never)).resolves.toBe('execCommand');
    expect(exec).toHaveBeenCalledWith('copy');
    expect(document.querySelector('textarea')).toBeNull();
  });

  it('reports a clear error when no clipboard path works', async () => {
    (document as unknown as { execCommand: unknown }).execCommand = () => false;
    const noClipboard = { clipboard: undefined } as never;
    await expect(copyText(JSON_TEXT, noClipboard)).rejects.toThrow(/Clipboard unavailable/);
  });
});
