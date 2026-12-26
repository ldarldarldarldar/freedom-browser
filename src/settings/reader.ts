// Appearance of the reader view (electron/reader.cjs draws the page; it checks the values again)
import type { ReaderPrefs } from './types';

export const READER_SIZE = { min: 14, max: 30, step: 1 };
export const READER_DEFAULTS: ReaderPrefs = { font: 'sans', size: 19, width: 'medium', theme: 'dark' };
export const READER_CHOICES = {
  font: ['sans', 'serif'],
  width: ['narrow', 'medium', 'wide'],
  theme: ['light', 'sepia', 'dark'],
} as const;

/** Stored value → usable preferences: anything unknown becomes the default */
export function cleanReaderPrefs(value: unknown): ReaderPrefs {
  const stored = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const pick = <T extends string>(allowed: readonly T[], key: string, fallback: T) => (allowed.includes(stored[key] as T) ? (stored[key] as T) : fallback);
  const size = typeof stored.size === 'number' && Number.isFinite(stored.size) ? Math.round(stored.size) : READER_DEFAULTS.size;
  return {
    font: pick(READER_CHOICES.font, 'font', READER_DEFAULTS.font),
    width: pick(READER_CHOICES.width, 'width', READER_DEFAULTS.width),
    theme: pick(READER_CHOICES.theme, 'theme', READER_DEFAULTS.theme),
    size: Math.min(READER_SIZE.max, Math.max(READER_SIZE.min, size)),
  };
}
