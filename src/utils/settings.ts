import { browser } from 'wxt/browser';
import { DEFAULT_SETTINGS, type ExtensionSettings } from '../types';

export const SETTINGS_KEY = 'settings';

/** Stored settings over the defaults (older installs lack newer keys). */
export function mergeSettings(stored?: Partial<ExtensionSettings> | null): ExtensionSettings {
  return { ...DEFAULT_SETTINGS, ...stored };
}

export async function loadSettings(): Promise<ExtensionSettings> {
  try {
    const result = await browser.storage.local.get(SETTINGS_KEY);
    return mergeSettings(result[SETTINGS_KEY] as Partial<ExtensionSettings> | undefined);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/** Every open tab picks the change up through `storage.onChanged`. */
export async function saveSettings(settings: ExtensionSettings): Promise<void> {
  await browser.storage.local.set({ [SETTINGS_KEY]: mergeSettings(settings) });
}
