import React, { useEffect, useState } from 'react';
import { Globe } from 'lucide-react';
import { BrowserTab } from '../browser/types';
import { useTranslation } from '../i18n';

export type LeaveMode = 'leave' | 'close' | 'quit';

interface LeavePageDialogProps {
  mode: LeaveMode;
  /** Tabs whose pages reported unsaved changes */
  tabs: BrowserTab[];
  onAnswer: (leave: boolean) => void;
}

const PREVIEW_COUNT = 4;

// Site icon, or a globe when there is none or it fails to load
const TabIcon: React.FC<{ src?: string }> = ({ src }) => {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <Globe className="w-3.5 h-3.5 shrink-0 text-[var(--fb-text-3)]" />;
  return <img src={src} alt="" className="w-3.5 h-3.5 shrink-0 rounded-sm" onError={() => setFailed(true)} />;
};

/** "Leave this page?": the page says it has changes that are not saved */
export const LeavePageDialog: React.FC<LeavePageDialogProps> = ({ mode, tabs, onAnswer }) => {
  const { t } = useTranslation();
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      onAnswer(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onAnswer]);

  const several = tabs.length > 1;
  const title = mode === 'quit' ? t('leave.titleQuit') : mode === 'leave' ? t('leave.title') : several ? t('leave.titleCloseMany') : t('leave.titleClose');
  const button = mode === 'leave' ? t('leave.leave') : t('leave.close');
  return (
    <div className="fixed inset-0 z-[99999] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-fade-in app-no-drag" onClick={() => onAnswer(false)}>
      <div
        id="leave-page-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="leave-page-title"
        aria-describedby="leave-page-desc"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[400px] rounded-[var(--fb-radius-xl)] border border-[var(--fb-border)] bg-[var(--fb-surface)] shadow-[var(--fb-shadow-pop)] text-[var(--fb-text)] animate-scale-in overflow-hidden"
      >
        <div className="px-5 pt-5">
          <h2 id="leave-page-title" className="text-[15px] font-semibold tracking-tight">{title}</h2>
          <p id="leave-page-desc" className="mt-1 text-xs leading-relaxed text-[var(--fb-text-2)]">{several ? t('leave.descMany') : t('leave.desc')}</p>
        </div>
        <ul className="mx-5 mt-3.5 rounded-[var(--fb-radius-md)] border border-[var(--fb-border)] bg-[var(--fb-bg)] divide-y divide-[var(--fb-border)]">
          {tabs.slice(0, PREVIEW_COUNT).map((tab) => (
            <li key={tab.id} className="flex items-center gap-2.5 px-3 py-2 min-w-0">
              <TabIcon src={tab.favicon} />
              <span className="truncate text-xs text-[var(--fb-text-2)]">{tab.title || tab.url}</span>
            </li>
          ))}
          {tabs.length > PREVIEW_COUNT && (
            <li className="px-3 py-1.5 text-[11px] text-[var(--fb-text-3)]">{t('closeConfirm.more', { count: tabs.length - PREVIEW_COUNT })}</li>
          )}
        </ul>
        <div className="flex justify-end gap-2 px-5 py-4 mt-4 border-t border-[var(--fb-border)] bg-[var(--fb-bg)]">
          <button
            type="button"
            id="leave-page-leave"
            onClick={() => onAnswer(true)}
            className="px-3.5 py-1.5 rounded-[var(--fb-radius-md)] text-xs border border-[var(--fb-border)] text-[var(--fb-text-2)] hover:text-[var(--fb-text)] hover:bg-[var(--fb-surface-hover)] transition-colors"
          >
            {button}
          </button>
          <button
            type="button"
            id="leave-page-stay"
            autoFocus
            onClick={() => onAnswer(false)}
            className="px-3.5 py-1.5 rounded-[var(--fb-radius-md)] text-xs font-semibold bg-[var(--fb-accent)] text-[var(--fb-on-accent)] hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--fb-accent)] transition-opacity"
          >
            {t('leave.stay')}
          </button>
        </div>
      </div>
    </div>
  );
};
