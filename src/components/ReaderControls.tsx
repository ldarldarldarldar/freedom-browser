import React from 'react';
import { Minus, Plus } from 'lucide-react';
import { ReaderPrefs } from '../settings/types';
import { READER_CHOICES, READER_SIZE } from '../settings/reader';
import { useTranslation } from '../i18n';
import type { TranslationKey } from '../i18n/translations';

const SWATCHES = { light: ['#ffffff', '#1f2328'], sepia: ['#f5ecd9', '#433422'], dark: ['#16181b', '#d9dce0'] } as const;

/** Font, size, width and background of the reader view */
export const ReaderControls: React.FC<{ prefs: ReaderPrefs; onChange: (prefs: ReaderPrefs) => void }> = ({ prefs, onChange }) => {
  const { t } = useTranslation();
  const choice = (key: 'font' | 'width' | 'theme', value: string, style?: React.CSSProperties) => {
    const selected = prefs[key] === value;
    return (
      <button
        key={value}
        type="button"
        id={`reader-${key}-${value}`}
        aria-pressed={selected}
        onClick={() => onChange({ ...prefs, [key]: value })}
        style={style}
        className={`flex-1 h-8 px-2 rounded-[var(--fb-radius-md)] border text-[11px] transition-colors ${
          selected
            ? 'border-[var(--fb-accent)] ring-1 ring-[var(--fb-accent)] text-[var(--fb-text)]'
            : 'border-[var(--fb-border)] text-[var(--fb-text-2)] hover:border-[var(--fb-border-strong)] hover:text-[var(--fb-text)]'
        }`}
      >
        {t(`reader.${key}.${value}` as TranslationKey)}
      </button>
    );
  };
  const sizeButton = (delta: number, Icon: React.ElementType, label: TranslationKey) => (
    <button
      type="button"
      id={delta < 0 ? 'reader-size-down' : 'reader-size-up'}
      title={t(label)}
      aria-label={t(label)}
      disabled={delta < 0 ? prefs.size <= READER_SIZE.min : prefs.size >= READER_SIZE.max}
      onClick={() => onChange({ ...prefs, size: prefs.size + delta })}
      className="w-8 h-8 flex items-center justify-center rounded-[var(--fb-radius-md)] border border-[var(--fb-border)] text-[var(--fb-text-2)] hover:text-[var(--fb-text)] hover:border-[var(--fb-border-strong)] disabled:opacity-30 disabled:pointer-events-none"
    >
      <Icon className="w-3.5 h-3.5" />
    </button>
  );
  const row = (label: TranslationKey, content: React.ReactNode) => (
    <div role="group" aria-label={t(label)}>
      <div className="mb-1.5 text-[11px] text-[var(--fb-text-3)]">{t(label)}</div>
      <div className="flex items-center gap-1.5">{content}</div>
    </div>
  );
  return (
    <div className="space-y-3">
      {row('reader.theme', READER_CHOICES.theme.map((v) => choice('theme', v, { backgroundColor: SWATCHES[v][0], color: SWATCHES[v][1] })))}
      {row('reader.font', READER_CHOICES.font.map((v) => choice('font', v, { fontFamily: v === 'serif' ? 'Georgia, "Noto Serif", serif' : undefined })))}
      {row('reader.size', (
        <>
          {sizeButton(-READER_SIZE.step, Minus, 'reader.smaller')}
          <span id="reader-size" className="flex-1 text-center text-xs tabular-nums text-[var(--fb-text)]">{prefs.size}</span>
          {sizeButton(READER_SIZE.step, Plus, 'reader.larger')}
        </>
      ))}
      {row('reader.width', READER_CHOICES.width.map((v) => choice('width', v)))}
    </div>
  );
};
