// One-time changes of the theme of an existing profile. Later choices are respected.
import type { BrowserSettings, ThemePresetId } from './types';
import { DEFAULT_SETTINGS } from './defaults';
import { THEME_PRESETS } from './themePresets';

/**
 * v2: redesign. v4 (0.6.7-1): the Vice City theme is gone: its users get the theme they had before it when it was
 * remembered, otherwise the default one. Every other theme stays.
 */
export function migrateTheme(settings: BrowserSettings, storedVersion: unknown, themeBeforeVice: string | null): BrowserSettings {
  const version = Number(storedVersion) || 0;
  const known = (id: string | null): id is Exclude<ThemePresetId, 'custom'> => Boolean(id) && Object.prototype.hasOwnProperty.call(THEME_PRESETS, id!);
  const next = { ...settings, uiDesignVersion: DEFAULT_SETTINGS.uiDesignVersion };
  const use = (id: Exclude<ThemePresetId, 'custom'>) => ({ ...next, themePreset: id, palette: { ...THEME_PRESETS[id] }, customBackgroundColor: THEME_PRESETS[id].mainBg });
  const fallback = DEFAULT_SETTINGS.themePreset as Exclude<ThemePresetId, 'custom'>;
  // A preset that no longer exists, whatever the version
  if (settings.themePreset !== 'custom' && !known(settings.themePreset)) return use(known(themeBeforeVice) ? themeBeforeVice : fallback);
  return version < 2 ? use(fallback) : next;
}
