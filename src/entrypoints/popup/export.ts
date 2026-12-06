/**
 * Snapshot export helpers for the popup — no extension permissions needed.
 *
 * Firefox closes the popup when the OS "Save as" dialog takes focus, which
 * destroys the popup's document and any Blob URL it created mid-download.
 * A `data:` URI carries the bytes in the URL itself, so the download manager
 * owns the content and the popup can disappear safely. No `"downloads"`
 * permission is used.
 *
 * Both actions must be invoked synchronously from the click handler (no
 * `await` before them) so they run inside the user-activation window.
 */

/**
 * Chrome caps URLs at ~2 MB. Above this, fall back to a Blob URL (fine in
 * Chrome, where the popup stays open); Firefox users still have Copy JSON.
 */
export const MAX_DATA_URI_LENGTH = 1_500_000;

export function snapshotDataUri(json: string): string {
  return `data:application/json;charset=utf-8,${encodeURIComponent(json)}`;
}

export function snapshotFilename(snapshot: { platform: string; exportedAt: string }): string {
  const stamp = snapshot.exportedAt.replace(/[:.]/g, '-').slice(0, 19);
  const platform = snapshot.platform.replace(/[^a-z0-9-]/gi, '') || 'page';
  return `spambot-guard-${platform}-${stamp}.json`;
}

export type DownloadMethod = 'data-uri' | 'blob';

export function triggerDownload(
  json: string,
  filename: string,
  doc: Document = document,
): DownloadMethod {
  const dataUri = snapshotDataUri(json);
  const useData = dataUri.length <= MAX_DATA_URI_LENGTH;
  const href = useData
    ? dataUri
    : URL.createObjectURL(new Blob([json], { type: 'application/json' }));

  const a = doc.createElement('a');
  a.href = href;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  doc.body.appendChild(a);
  a.click();
  a.remove();
  if (!useData) setTimeout(() => URL.revokeObjectURL(href), 60_000);
  return useData ? 'data-uri' : 'blob';
}

export type CopyMethod = 'clipboard' | 'execCommand';

/**
 * Copy text: async Clipboard API first (allowed in extension pages during a
 * user gesture, no `clipboardWrite` permission), then a hidden-textarea
 * `execCommand('copy')` fallback for older/locked-down environments.
 */
export async function copyText(
  text: string,
  nav: Pick<Navigator, 'clipboard'> | undefined = globalThis.navigator,
  doc: Document = document,
): Promise<CopyMethod> {
  try {
    if (nav?.clipboard?.writeText) {
      await nav.clipboard.writeText(text);
      return 'clipboard';
    }
  } catch {
    // fall through to legacy path
  }

  const ta = doc.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  doc.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = typeof doc.execCommand === 'function' && doc.execCommand('copy');
  } finally {
    ta.remove();
  }
  if (!ok) throw new Error('Clipboard unavailable — select and copy manually.');
  return 'execCommand';
}
