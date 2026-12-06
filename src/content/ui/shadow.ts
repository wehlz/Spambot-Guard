/**
 * Closed shadow roots for everything we draw: host-page CSS can't reach in
 * and page scripts can't read our UI. Each stylesheet is built once and
 * adopted by every root that uses it.
 */
import { currentTheme } from './theme';

const roots = new WeakMap<Element, ShadowRoot>();
const sheets = new Map<string, CSSStyleSheet | null>();

function sheetFor(css: string): CSSStyleSheet | null {
  if (!sheets.has(css)) {
    let sheet: CSSStyleSheet | null = null;
    try {
      sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
    } catch {
      sheet = null; // no constructable stylesheets here: fall back to <style>
    }
    sheets.set(css, sheet);
  }
  return sheets.get(css)!;
}

/** Create `tag` with a closed shadow root styled by `css`. */
export function createHost(tag: string, css: string): { host: HTMLElement; root: ShadowRoot } {
  const host = document.createElement(tag);
  host.setAttribute('data-theme', currentTheme());
  const root = host.attachShadow({ mode: 'closed' });
  const sheet = sheetFor(css);
  try {
    if (!sheet) throw new Error('no sheet');
    root.adoptedStyleSheets = [sheet];
  } catch {
    const style = document.createElement('style');
    style.textContent = css;
    root.append(style);
  }
  roots.set(host, root);
  return { host, root };
}

/** The shadow root of a host we created. */
export function shadow(host: Element): ShadowRoot | undefined {
  return roots.get(host);
}
