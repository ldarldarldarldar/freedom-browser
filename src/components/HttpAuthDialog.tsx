import React, { useEffect, useState } from 'react';
import { KeyRound, ShieldAlert } from 'lucide-react';
import { useTranslation } from '../i18n';

interface HttpAuthDialogProps {
  request: HttpAuthRequest;
  onAnswer: (login: { username: string; password: string } | null) => void;
}

/** Login a site asks for in the browser itself (HTTP authentication). Nothing is stored. */
export const HttpAuthDialog: React.FC<HttpAuthDialogProps> = ({ request, onAnswer }) => {
  const { t } = useTranslation();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      onAnswer(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onAnswer]);

  const field = 'w-full h-9 px-3 rounded-[var(--fb-radius-md)] border border-[var(--fb-border)] bg-[var(--fb-input)] text-xs text-[var(--fb-text)] focus:outline-none focus:border-[var(--fb-accent)]';
  return (
    <div className="fixed inset-0 z-[99998] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-fade-in app-no-drag">
      <form
        id="http-auth-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="http-auth-title"
        onSubmit={(e) => {
          e.preventDefault();
          onAnswer({ username, password });
        }}
        className="w-full max-w-[380px] rounded-[var(--fb-radius-xl)] border border-[var(--fb-border)] bg-[var(--fb-surface)] shadow-[var(--fb-shadow-pop)] text-[var(--fb-text)] animate-scale-in overflow-hidden"
      >
        <div className="px-5 pt-5">
          <h2 id="http-auth-title" className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
            <KeyRound className="w-4 h-4 shrink-0 text-[var(--fb-accent)]" />
            {t('auth.title')}
          </h2>
          <p className="mt-1.5 text-xs text-[var(--fb-text-2)]">{request.isProxy ? t('auth.byProxy') : t('auth.bySite')}</p>
          <p id="http-auth-host" className="mt-0.5 text-[13px] font-medium break-all">{request.host}</p>
          {!request.secure && (
            <p id="http-auth-insecure" className="mt-3 flex gap-2 text-[11px] leading-relaxed text-amber-400">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              {t('auth.insecure')}
            </p>
          )}
          {request.retry && <p id="http-auth-retry" role="alert" className="mt-3 text-[11px] text-rose-400">{t('auth.retry')}</p>}
        </div>
        <div className="px-5 mt-4 space-y-3">
          <label className="block">
            <span className="block mb-1 text-[11px] text-[var(--fb-text-2)]">{t('auth.username')}</span>
            <input id="http-auth-username" type="text" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus autoComplete="off" spellCheck={false} className={field} />
          </label>
          <label className="block">
            <span className="block mb-1 text-[11px] text-[var(--fb-text-2)]">{t('auth.password')}</span>
            <input id="http-auth-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" className={field} />
          </label>
        </div>
        <div className="flex justify-end gap-2 px-5 py-4 mt-4 border-t border-[var(--fb-border)] bg-[var(--fb-bg)]">
          <button type="button" id="http-auth-cancel" onClick={() => onAnswer(null)} className="px-3.5 py-1.5 rounded-[var(--fb-radius-md)] text-xs text-[var(--fb-text-2)] hover:text-[var(--fb-text)] hover:bg-[var(--fb-surface-hover)] transition-colors">
            {t('closeConfirm.cancel')}
          </button>
          <button type="submit" id="http-auth-submit" className="px-3.5 py-1.5 rounded-[var(--fb-radius-md)] text-xs font-semibold bg-[var(--fb-accent)] text-[var(--fb-on-accent)] hover:opacity-90 transition-opacity">
            {t('auth.submit')}
          </button>
        </div>
      </form>
    </div>
  );
};
