import React, { useState, useEffect } from 'react';
import { Minus, Square, Copy, X } from 'lucide-react';
import { nativeBridge, isElectronEnvironment } from '../services/nativeBridge';
import { useTranslation } from '../i18n';

interface WindowControlsProps {
  onClose?: () => void;
}

export const WindowControls: React.FC<WindowControlsProps> = ({ onClose }) => {
  const { t } = useTranslation();
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    // Query initial maximized state
    nativeBridge.isWindowMaximized().then(setIsMaximized);

    // Subscribe to runtime window maximize/restore events
    if ((window as any).electronAPI?.on) {
      const unsub = (window as any).electronAPI.on(
        'window-maximized-change',
        (maximized: boolean) => {
          setIsMaximized(maximized);
        }
      );
      return unsub;
    }
  }, []);

  const handleMinimize = (e: React.MouseEvent) => {
    e.stopPropagation();
    nativeBridge.minimizeWindow();
  };

  const handleMaximize = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const next = await nativeBridge.maximizeWindow();
    setIsMaximized(next);
  };

  const handleClose = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onClose) {
      onClose();
    } else {
      nativeBridge.closeWindow();
    }
  };

  if (!isElectronEnvironment()) {
    return null;
  }

  return (
    <div className="flex items-center h-full ml-1 shrink-0 select-none app-no-drag">
      <button
        id="window-btn-minimize"
        type="button"
        onClick={handleMinimize}
        title={t('window.minimize')}
        aria-label={t('window.minimize')}
        className="w-11 h-full flex items-center justify-center text-neutral-400 hover:text-white hover:bg-white/10 active:bg-white/15 transition-colors cursor-pointer"
      >
        <Minus className="w-3.5 h-3.5" />
      </button>

      <button
        id="window-btn-maximize"
        type="button"
        onClick={handleMaximize}
        title={isMaximized ? t('window.restore') : t('window.maximize')}
        aria-label={isMaximized ? t('window.restore') : t('window.maximize')}
        className="w-11 h-full flex items-center justify-center text-neutral-400 hover:text-white hover:bg-white/10 active:bg-white/15 transition-colors cursor-pointer"
      >
        {isMaximized ? (
          <Copy className="w-3 h-3 rotate-180" />
        ) : (
          <Square className="w-3 h-3" />
        )}
      </button>

      <button
        id="window-btn-close"
        type="button"
        onClick={handleClose}
        title={t('window.close')}
        aria-label={t('window.close')}
        className="w-11 h-full flex items-center justify-center text-neutral-400 hover:text-white hover:bg-[#e81123] active:bg-[#c90f1d] transition-colors cursor-pointer"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
