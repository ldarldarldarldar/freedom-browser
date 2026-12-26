import React, { useState, useEffect, useRef } from 'react';
import { DockEdge, ReaderPrefs } from '../settings/types';
import {
  Puzzle,
  GripVertical,
  Move,
  VenetianMask,
  ArrowLeft,
  ArrowRight,
  RotateCcw,
  X,
  Home,
  Shield,
  ShieldAlert,
  Search,
  Lock,
  Menu,
  Activity,
  Download,
  Terminal,
  Settings as SettingsIcon,
  Star,
  AppWindow,
  ExternalLink,
  Zap,
  History as HistoryIcon,
  Bookmark as BookmarkIcon,
  ZoomIn,
  ZoomOut,
  ArrowUpDown,
  Cpu,
  Copy,
  ArrowDownAZ,
  Globe,
  Columns2,
  Printer,
  FileDown,
  BookOpen,
  ALargeSmall,
} from 'lucide-react';
import { BrowserTab } from '../browser/types';
import { SearchEngineId } from '../settings/types';
import { SearchEngineService } from '../services/searchEngineService';
import { nativeBridge } from '../services/nativeBridge';
import { TabSortMode } from '../services/tabSortService';
import { useTranslation } from '../i18n';
import { usePanel } from '../hooks/usePanel';
import { SiteSettingsControls } from './SiteSettingsControls';
import { useNewTabElements } from '../hooks/useNewTabElements';
import { ResizeHandle } from './ResizeHandle';
import { ReaderControls } from './ReaderControls';
import { SuggestionList } from './SuggestionList';
import { useOmnibox } from '../hooks/useOmnibox';

interface NavigationProps {
  currentTab: BrowserTab | undefined;
  onNavigate: (url: string) => void;
  onBack: () => void;
  onForward: () => void;
  onReload: () => void;
  onStop: () => void;
  onHome: () => void;
  onOpenSettings: () => void;
  onOpenTaskManager: () => void;
  onOpenDownloads: () => void;
  onToggleDevTools: () => void;
  onOpenAbout: () => void;
  /** Main menu → Edit layout */
  onEditLayout?: () => void;
  defaultSearchEngine: SearchEngineId;
  downloadsCount: number;
  headerColorClass?: string;
  isDevToolsOpen: boolean;
  isBookmarked?: boolean;
  onToggleBookmark?: () => void;
  onOpenBookmarks?: () => void;
  onOpenHistory?: () => void;
  onToggleFind?: () => void;
  onPrint?: () => void;
  onSavePdf?: () => void;
  /** Reader view: not offered, offered for this page, or shown now */
  readerState?: 'off' | 'available' | 'on';
  onToggleReader?: () => void;
  readerPrefs?: ReaderPrefs;
  onReaderPrefs?: (prefs: ReaderPrefs) => void;
  onSearchTabs?: () => void;
  /** Blocked pop-up icon → an address the blocker stopped, opened in a new tab */
  onOpenBlockedPopup?: (url: string) => void;
  zoomLevel?: number;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onResetZoom?: () => void;
  onSortTabs?: (mode: TabSortMode) => void;
  isSplitView?: boolean;
  onToggleSplitView?: () => void;
  onToggleFRCPopover?: () => void;
  isFRCPopoverOpen?: boolean;
  browserRamMb?: number;
  systemRamMb?: number;
  memoryPressureLevel?: 'normal' | 'moderate' | 'critical';
  onNewPrivateTab?: () => void;
  onManageExtensions?: () => void;
  /** Window edge the toolbar is docked to; left/right render it as a vertical panel */
  dock?: DockEdge;
  onDockDragStart?: (e: React.PointerEvent) => void;
  privacyToggles?: { key: string; label: string; value: boolean; icon: React.ElementType }[];
  onTogglePrivacy?: (key: string) => void;
}

export const Navigation: React.FC<NavigationProps> = ({
  currentTab,
  onNavigate,
  onBack,
  onForward,
  onReload,
  onStop,
  onHome,
  onOpenSettings,
  onOpenTaskManager,
  onOpenDownloads,
  onToggleDevTools,
  onOpenAbout,
  onEditLayout,
  defaultSearchEngine,
  downloadsCount,
  headerColorClass = 'bg-[var(--fb-bg)]',
  isDevToolsOpen,
  isBookmarked = false,
  onToggleBookmark,
  onOpenBookmarks,
  onOpenHistory,
  onToggleFind,
  onPrint,
  onSavePdf,
  readerState = 'off',
  onToggleReader,
  readerPrefs,
  onReaderPrefs,
  onSearchTabs,
  onOpenBlockedPopup,
  zoomLevel = 100,
  onZoomIn,
  onZoomOut,
  onResetZoom,
  onSortTabs,
  isSplitView = false,
  onToggleSplitView,
  onToggleFRCPopover,
  isFRCPopoverOpen = false,
  browserRamMb,
  systemRamMb,
  memoryPressureLevel = 'normal',
  privacyToggles,
  onTogglePrivacy,
  onNewPrivateTab,
  onManageExtensions,
  dock = 'top',
  onDockDragStart,
}) => {
  const vertical = dock === 'left' || dock === 'right';
  // Popups open upward when the toolbar sits at the bottom of the window
  const popUp = dock === 'bottom';
  const { t } = useTranslation();
  const { getScale } = useNewTabElements();
  const [inputValue, setInputValue] = useState('');
  const [isDropTarget, setIsDropTarget] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [showMenu, setShowMenu] = usePanel('menu');
  // Chrome extensions (puzzle button)
  const [showExtensions, setShowExtensions] = usePanel('extensions');
  const [extensions, setExtensions] = useState<FreedomExtensionInfo[]>([]);
  const extensionsApi = window.electronAPI?.extensions;
  useEffect(() => {
    if (!extensionsApi) return;
    const load = () => extensionsApi.list().then(setExtensions).catch(() => {});
    load();
    window.addEventListener('freedom-extensions-changed', load);
    return () => window.removeEventListener('freedom-extensions-changed', load);
  }, [extensionsApi]);
  const [showSecurityDetails, setShowSecurityDetails] = usePanel('security');
  const [showBlockedPopups, setShowBlockedPopups] = usePanel('blockedPopups');
  const [showReaderView, setShowReaderView] = usePanel('readerView');
  const currentSiteLabel = (() => {
    try {
      return new URL(currentTab?.url || '').hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  })();
  const blockedPopups = currentTab?.blockedPopups || [];
  const [popupsChoice, setPopupsChoice] = useState<'allow' | 'block'>('block');
  useEffect(() => {
    if (showBlockedPopups) setPopupsChoice('block');
  }, [showBlockedPopups]);
  // Site rules apply to web pages only; the main process checks the address itself
  const currentTabWebContentsId = (anyPage = false) => {
    if (!currentTab || (!anyPage && !/^https?:/.test(currentTab.url))) return undefined;
    try {
      return nativeBridge.getWebview(currentTab.id)?.getWebContentsId?.();
    } catch {
      return undefined;
    }
  };
  const inputRef = useRef<HTMLInputElement | null>(null);
  const omnibox = useOmnibox({ value: inputValue, setValue: setInputValue, inputRef, currentTab, isPrivate: Boolean(currentTab?.isPrivate), onNavigate });

  // Sync address input when current tab changes; an address being typed survives the page's own redirects
  const shownTabId = useRef<string | undefined>(undefined);
  useEffect(() => {
    const sameTab = shownTabId.current === currentTab?.id;
    shownTabId.current = currentTab?.id;
    if (sameTab && omnibox.isOpen) return;
    omnibox.close();
    if (currentTab) {
      if (currentTab.url === 'freedom://newtab') {
        setInputValue('');
      } else {
        setInputValue(SearchEngineService.addressOf(currentTab.url));
      }
    }
  }, [currentTab?.id, currentTab?.url]);

  // Links, images and selected text dragged from a page: open the link / search the text
  const handleDragOver = (e: React.DragEvent) => {
    if (!SearchEngineService.isDroppableData(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'link';
    setIsDropTarget(true);
  };
  const handleDrop = (e: React.DragEvent) => {
    setIsDropTarget(false);
    const target = SearchEngineService.resolveDroppedData(e.dataTransfer, defaultSearchEngine);
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();
    onNavigate(target);
    inputRef.current?.blur();
  };

  // https alone is not enough: a page with a refused or bypassed certificate is marked insecure by the tab
  // A Word document view counts as the address it was opened from
  const tabUrl = SearchEngineService.addressOf(currentTab?.url ?? '');
  const securityState: 'internal' | 'secure' | 'certError' | 'local' | 'insecure' =
    tabUrl.startsWith('freedom://') ? 'internal'
    : tabUrl.startsWith('https://') ? (currentTab?.security === 'insecure' ? 'certError' : 'secure')
    : tabUrl.startsWith('file://') ? 'local'
    : 'insecure';
  const isSecure = securityState === 'internal' || securityState === 'secure';
  const securityTitle = {
    internal: t('nav.securityInternal'),
    secure: t('nav.securitySecure'),
    certError: t('nav.securityCertError'),
    local: t('nav.securityLocal'),
    insecure: t('nav.securityInsecure'),
  }[securityState];

  return (
    <header
      id="browser-nav-toolbar"
      data-dock={dock}
      style={{ zoom: getScale('toolbar') }}
      className={`flex select-none relative z-30 bg-[var(--fb-chrome)] border-[var(--fb-border)] app-drag-region ${
        vertical
          ? `flex-col items-stretch w-[264px] shrink-0 p-2 gap-2 ${dock === 'left' ? 'border-r' : 'border-l'}`
          : `items-center h-[var(--fb-toolbar-h)] px-2 gap-1.5 ${dock === 'bottom' ? 'border-t' : 'border-b'}`
      }`}
      onDoubleClick={(e) => {
        if (e.target === e.currentTarget || (e.target as HTMLElement).id === 'browser-nav-toolbar') {
          nativeBridge.maximizeWindow();
        }
      }}
    >
      {onDockDragStart && <ResizeHandle id="toolbar" dock={dock} />}
      {/* Navigation History Controls (+ dock grip) */}
      <div className="flex items-center gap-0.5 app-no-drag">
        {onDockDragStart && (
          <button
            id="toolbar-dock-grip"
            type="button"
            onPointerDown={onDockDragStart}
            title={t('layout.dockHint')}
            aria-label={t('layout.dockHint')}
            className="w-5 h-7 flex items-center justify-center rounded-[var(--fb-radius-sm)] text-neutral-500 hover:text-white hover:bg-white/[0.08] cursor-grab touch-none"
          >
            <GripVertical className="w-3.5 h-3.5" />
          </button>
        )}
        <button
          id="nav-btn-back"
          type="button"
          onClick={onBack}
          disabled={!currentTab?.canGoBack}
          className="w-7 h-7 flex items-center justify-center rounded-[var(--fb-radius-sm)] text-neutral-400 hover:text-white hover:bg-white/[0.08] disabled:opacity-25 disabled:pointer-events-none active:scale-95 transition-all"
          title={t('nav.back')}
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
        <button
          id="nav-btn-forward"
          type="button"
          onClick={onForward}
          disabled={!currentTab?.canGoForward}
          className="w-7 h-7 flex items-center justify-center rounded-[var(--fb-radius-sm)] text-neutral-400 hover:text-white hover:bg-white/[0.08] disabled:opacity-25 disabled:pointer-events-none active:scale-95 transition-all"
          title={t('nav.forward')}
        >
          <ArrowRight className="w-4 h-4" />
        </button>
        <button
          id="nav-btn-reload"
          type="button"
          onClick={currentTab?.isLoading ? onStop : onReload}
          className="w-7 h-7 flex items-center justify-center rounded-[var(--fb-radius-sm)] text-neutral-400 hover:text-white hover:bg-white/[0.08] active:scale-95 transition-all"
          title={currentTab?.isLoading ? t('nav.stop') : t('nav.reload')}
        >
          {currentTab?.isLoading ? <X className="w-4 h-4 text-emerald-400" /> : <RotateCcw className="w-4 h-4" />}
        </button>
        <button
          id="nav-btn-home"
          type="button"
          onClick={onHome}
          className="w-7 h-7 flex items-center justify-center rounded-[var(--fb-radius-sm)] text-neutral-400 hover:text-white hover:bg-white/[0.08] active:scale-95 transition-all"
          title={t('nav.home')}
        >
          <Home className="w-4 h-4" />
        </button>
      </div>

      {/* Omni Address & Search Bar */}
      <div className={`${vertical ? 'flex-none' : 'flex-1 min-w-0'} relative app-no-drag`}>
        <form
          onSubmit={omnibox.onSubmit}
          onDragOver={handleDragOver}
          onDragLeave={() => setIsDropTarget(false)}
          onDrop={handleDrop}
          className="w-full"
        >
          <div
            className={`flex items-center w-full h-7 px-2 rounded-[var(--fb-radius-md)] border transition-colors duration-150 ${
              omnibox.isOpen
                ? `bg-[var(--fb-surface)] border-emerald-500/50 text-white ${popUp ? 'rounded-t-none' : 'rounded-b-none'}`
                : isFocused || isDropTarget
                ? 'bg-[var(--fb-input)] border-emerald-500/50 ring-2 ring-emerald-500/15 text-white'
                : 'bg-[var(--fb-input)] hover:bg-[var(--fb-surface-hover)] border-[var(--fb-border)] hover:border-[var(--fb-border-strong)] text-neutral-200'
            }`}
          >
            {/* Security Indicator */}
            <button
              type="button"
              data-panel-toggle="security"
              onClick={() => setShowSecurityDetails((v) => !v)}
              className="mr-2 flex items-center gap-1.5 px-1.5 py-0.5 rounded-md hover:bg-white/10 text-xs text-neutral-400 hover:text-white transition-colors"
              title={securityTitle}
              aria-label={securityTitle}
            >
              {securityState === 'internal' ? (
                <Search className="w-3.5 h-3.5 text-neutral-500" />
              ) : isSecure ? (
                <Lock className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
              )}
            </button>

            {/* URL / Search Input */}
            <input
              ref={inputRef}
              id="browser-omnibar-input"
              type="text"
              value={inputValue}
              {...omnibox.inputProps}
              onFocus={() => setIsFocused(true)}
              onBlur={() => {
                setIsFocused(false);
                omnibox.close();
              }}
              placeholder={t('nav.searchPlaceholderEmpty')}
              className="w-full bg-transparent text-xs text-neutral-100 focus:outline-none placeholder-neutral-500 font-normal"
              spellCheck={false}
            />

            {/* Zoom Indicator Badge (shown when not 100%) */}
            {zoomLevel !== 100 && onResetZoom && (
              <button
                type="button"
                onClick={onResetZoom}
                title={t('nav.zoomBadge', { zoom: zoomLevel })}
                className="px-1.5 py-0.5 rounded text-[10px] font-mono font-medium text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 hover:bg-emerald-500/20 transition-colors shrink-0 mr-1"
              >
                {zoomLevel}%
              </button>
            )}

            {/* Quick action button inside omnibar */}
            {inputValue && (
              <button
                type="button"
                onClick={() => {
                  omnibox.close();
                  setInputValue('');
                }}
                className="p-1 rounded-md text-neutral-500 hover:text-neutral-200 hover:bg-white/10 transition-colors"
                title={t('nav.clearAddress')}
              >
                <X className="w-3 h-3" />
              </button>
            )}

            {/* Pop-ups the blocker stopped on this page */}
            {blockedPopups.length > 0 && (
              <button
                type="button"
                id="btn-blocked-popups"
                data-panel-toggle="blockedPopups"
                onClick={() => setShowBlockedPopups((v) => !v)}
                title={t('popups.blockedTitle')}
                aria-label={t('popups.blockedTitle')}
                className={`p-1 rounded-md transition-colors shrink-0 ${showBlockedPopups ? 'text-amber-300 bg-white/10' : 'text-amber-400/90 hover:text-amber-300 hover:bg-white/10'}`}
              >
                <AppWindow className="w-3.5 h-3.5" />
              </button>
            )}

            {/* Reader view: its look, and the switch */}
            {readerState === 'on' && onReaderPrefs && (
              <button
                type="button"
                id="btn-reader-prefs"
                data-panel-toggle="readerView"
                onClick={() => setShowReaderView((v) => !v)}
                title={t('reader.look')}
                aria-label={t('reader.look')}
                className={`p-1 rounded-md transition-colors shrink-0 ${showReaderView ? 'text-white bg-white/10' : 'text-neutral-400 hover:text-neutral-200 hover:bg-white/10'}`}
              >
                <ALargeSmall className="w-4 h-4" />
              </button>
            )}
            {readerState !== 'off' && onToggleReader && (
              <button
                type="button"
                id="btn-reader"
                aria-pressed={readerState === 'on'}
                onClick={onToggleReader}
                title={`${readerState === 'on' ? t('reader.exit') : t('reader.open')} (F9)`}
                aria-label={readerState === 'on' ? t('reader.exit') : t('reader.open')}
                className={`p-1 rounded-md transition-colors shrink-0 ${readerState === 'on' ? 'text-emerald-400 bg-emerald-500/15' : 'text-neutral-400 hover:text-neutral-200 hover:bg-white/10'}`}
              >
                <BookOpen className="w-3.5 h-3.5" />
              </button>
            )}

            {/* Bookmark Current Page Star Button */}
            {onToggleBookmark && currentTab && !currentTab.url.startsWith('freedom://newtab') && (
              <button
                type="button"
                onClick={onToggleBookmark}
                title={isBookmarked ? t('nav.editBookmarkTab') : t('nav.bookmarkTab')}
                className={`p-1 rounded-md transition-colors shrink-0 ${
                  isBookmarked
                    ? 'text-emerald-400 hover:text-emerald-300'
                    : 'text-neutral-500 hover:text-neutral-200 hover:bg-white/10'
                }`}
              >
                <Star
                  className={`w-3.5 h-3.5 transition-transform active:scale-125 ${
                    isBookmarked ? 'fill-emerald-400 text-emerald-400' : ''
                  }`}
                />
              </button>
            )}
          </div>
        </form>
        {omnibox.isOpen && (
          <SuggestionList list={omnibox.list} up={popUp} wide={vertical} className={dock === 'left' ? 'left-0 w-[420px]' : dock === 'right' ? 'right-0 w-[420px]' : 'left-0 right-0'} />
        )}

        {showReaderView && readerState === 'on' && readerPrefs && onReaderPrefs && (
          <div
            id="reader-prefs"
            data-panel="readerView"
            className={`absolute ${popUp ? 'bottom-9' : 'top-9'} right-0 w-72 max-w-[calc(100vw-24px)] p-3.5 rounded-[var(--fb-radius-lg)] bg-[var(--fb-surface)] border border-[var(--fb-border)] shadow-[var(--fb-shadow-pop)] z-50 animate-fade-in`}
          >
            <ReaderControls prefs={readerPrefs} onChange={onReaderPrefs} />
          </div>
        )}

        {/* Blocked pop-ups: open one, or allow them for the site (as Chromium/Brave do) */}
        {showBlockedPopups && blockedPopups.length > 0 && (
          <div
            id="blocked-popups"
            data-panel="blockedPopups"
            className={`absolute ${popUp ? 'bottom-9' : 'top-9'} right-0 w-80 max-w-[calc(100vw-24px)] p-3 rounded-[var(--fb-radius-lg)] bg-[var(--fb-surface)] border border-[var(--fb-border)] shadow-[var(--fb-shadow-pop)] z-50 text-xs text-neutral-200 animate-fade-in`}
          >
            <div className="font-semibold text-white mb-2">{t('popups.blockedTitle')}</div>
            <ul className="space-y-0.5 max-h-40 overflow-y-auto mb-2.5">
              {blockedPopups.map((url) => (
                <li key={url}>
                  <button
                    type="button"
                    data-blocked-popup={url}
                    onClick={() => {
                      const id = currentTabWebContentsId(true);
                      if (id) window.electronAPI?.blockedPopups?.remove(id, url);
                      setShowBlockedPopups(false);
                      onOpenBlockedPopup?.(url);
                    }}
                    title={url}
                    className="w-full text-left truncate px-1.5 py-1 rounded-md text-sky-300 hover:bg-white/[0.06] hover:text-sky-200"
                  >
                    {url}
                  </button>
                </li>
              ))}
            </ul>
            <div className="space-y-1.5 text-[11px] text-neutral-300">
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="radio" name="popups-choice" id="popups-allow" checked={popupsChoice === 'allow'} onChange={() => setPopupsChoice('allow')} className="mt-0.5 accent-emerald-500" />
                <span>{t('popups.alwaysAllow', { site: currentSiteLabel })}</span>
              </label>
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="radio" name="popups-choice" id="popups-block" checked={popupsChoice === 'block'} onChange={() => setPopupsChoice('block')} className="mt-0.5 accent-emerald-500" />
                <span>{t('popups.keepBlocking')}</span>
              </label>
            </div>
            <div className="flex justify-end mt-3">
              <button
                type="button"
                id="popups-done"
                onClick={async () => {
                  const id = currentTabWebContentsId(true);
                  if (popupsChoice === 'allow' && id) {
                    await window.electronAPI?.siteSettings?.set(id, 'popups', 'allow');
                    await window.electronAPI?.blockedPopups?.remove(id);
                  }
                  setShowBlockedPopups(false);
                }}
                className="px-3 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-medium"
              >
                {t('popups.done')}
              </button>
            </div>
          </div>
        )}

        {/* Security / Privacy details popup */}
        {showSecurityDetails && (
          <div data-panel="security" className={`absolute ${popUp ? 'bottom-9' : 'top-9'} left-0 w-80 max-w-[calc(100vw-24px)] p-3.5 rounded-[var(--fb-radius-lg)] bg-[var(--fb-surface)] border border-[var(--fb-border)] shadow-[var(--fb-shadow-pop)] z-50 text-xs text-neutral-200 animate-fade-in`}>
            <div className="flex items-center gap-2 mb-2.5 pb-2 border-b border-white/[0.08]">
              <Shield className="w-4 h-4 text-emerald-400" />
              <span className="font-semibold text-white tracking-tight">{t('nav.guardTitle')}</span>
            </div>
            <div className="space-y-1.5 text-[11px] text-neutral-300">
              <p className="flex justify-between">
                <span>{t('nav.encryption')}</span>
                <span className={`font-mono ${isSecure ? 'text-emerald-400' : 'text-amber-400'}`}>
                  {securityState === 'certError'
                    ? t('nav.certNotVerified')
                    : securityState === 'local'
                    ? t('nav.localFile')
                    : isSecure
                    ? t('nav.tlsVerified')
                    : t('nav.unencrypted')}
                </span>
              </p>
              <p className="flex justify-between">
                <span>{t('nav.telemetry')}</span>
                <span className="text-emerald-400 font-mono">{t('nav.strictlyDisabled')}</span>
              </p>
              <p className="flex justify-between">
                <span>{t('nav.cookies')}</span>
                <span className="text-emerald-400 font-mono">{t('nav.blocked')}</span>
              </p>
              <p className="flex justify-between">
                <span>{t('nav.sandbox')}</span>
                <span className="text-emerald-400 font-mono">{t('nav.isolated')}</span>
              </p>
            </div>
            <SiteSettingsControls
              webContentsId={currentTabWebContentsId()}
              onReload={() => {
                setShowSecurityDetails(false);
                onReload();
              }}
            />
          </div>
        )}
      </div>

      {/* Right Controls: Split View, Find, History, Bookmarks, Task Manager, Downloads, DevTools, Menu */}
      <div className={`flex items-center gap-0.5 shrink-0 app-no-drag ${vertical ? 'flex-wrap' : ''}`}>
        {/* Split View Toggle Button */}
        {onToggleSplitView && (
          <button
            id="btn-toggle-split-view"
            type="button"
            onClick={onToggleSplitView}
            className={`w-7 h-7 flex items-center justify-center rounded-[var(--fb-radius-sm)] active:scale-95 transition-all ${
              isSplitView
                ? 'text-emerald-400 bg-emerald-500/15 border border-emerald-500/30'
                : 'text-neutral-400 hover:text-white hover:bg-white/[0.08]'
            }`}
            title={isSplitView ? t('nav.exitSplitView') : t('nav.splitView')}
          >
            <Columns2 className="w-4 h-4" />
          </button>
        )}

        {/* Find in page toggle button */}
        {onToggleFind && (
          <button
            id="btn-toggle-find"
            type="button"
            onClick={onToggleFind}
            className="w-7 h-7 flex items-center justify-center rounded-[var(--fb-radius-sm)] text-neutral-400 hover:text-white hover:bg-white/[0.08] active:scale-95 transition-all"
            title={t('nav.findInPage')}
          >
            <Search className="w-4 h-4" />
          </button>
        )}

        {/* Bookmarks Manager button */}
        {onOpenBookmarks && (
          <button
            id="btn-open-bookmarks"
            type="button"
            data-panel-toggle="bookmarks"
            onClick={onOpenBookmarks}
            className="w-7 h-7 flex items-center justify-center rounded-[var(--fb-radius-sm)] text-neutral-400 hover:text-white hover:bg-white/[0.08] active:scale-95 transition-all"
            title={t('nav.bookmarks')}
          >
            <BookmarkIcon className="w-4 h-4" />
          </button>
        )}

        {/* History button */}
        {onOpenHistory && (
          <button
            id="btn-open-history"
            type="button"
            data-panel-toggle="history"
            onClick={onOpenHistory}
            className="w-7 h-7 flex items-center justify-center rounded-[var(--fb-radius-sm)] text-neutral-400 hover:text-white hover:bg-white/[0.08] active:scale-95 transition-all"
            title={t('nav.historyTooltip')}
          >
            <HistoryIcon className="w-4 h-4" />
          </button>
        )}

        {/* Chrome extensions */}
        {extensionsApi && (
          <div className="relative">
            <button
              id="btn-extensions"
              type="button"
              data-panel-toggle="extensions"
              onClick={() => setShowExtensions((v) => !v)}
              className={`w-7 h-7 flex items-center justify-center rounded-[var(--fb-radius-sm)] transition-colors ${
                showExtensions ? 'text-white bg-white/[0.08]' : 'text-neutral-400 hover:text-white hover:bg-white/[0.08]'
              }`}
              title={t('ext.toolbar')}
            >
              <Puzzle className="w-4 h-4" />
            </button>
            {showExtensions && (
              <div
                id="extensions-menu"
                data-panel="extensions"
                className={`absolute ${dock === 'left' ? 'left-0' : 'right-0'} ${popUp ? 'bottom-9' : 'top-9'} w-64 p-1.5 rounded-[var(--fb-radius-lg)] bg-[var(--fb-surface)] border border-[var(--fb-border)] shadow-[var(--fb-shadow-pop)] z-50 text-xs text-neutral-200 animate-fade-in`}
              >
                {extensions.filter((e) => e.enabled).length === 0 && (
                  <div className="px-2.5 py-2 text-neutral-500">{t('ext.empty')}</div>
                )}
                {extensions
                  .filter((e) => e.enabled)
                  .map((ext) => (
                    <button
                      key={ext.folder}
                      type="button"
                      disabled={!ext.popup}
                      onClick={(e) => {
                        const r = (e.currentTarget.closest('.relative') as HTMLElement).getBoundingClientRect();
                        setShowExtensions(false);
                        extensionsApi.open(ext.folder, 'popup', { x: Math.round(r.right), y: Math.round(r.bottom + 4) });
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-white/[0.08] disabled:hover:bg-transparent flex items-center gap-2 text-neutral-300 hover:text-white"
                    >
                      {ext.icon ? <img src={ext.icon} alt="" className="w-4 h-4 rounded-sm" /> : <Puzzle className="w-4 h-4 text-neutral-500" />}
                      <span className="truncate flex-1">{ext.name}</span>
                      {!ext.popup && <span className="text-[10px] text-neutral-600">{t('ext.noPopup')}</span>}
                    </button>
                  ))}
                {onManageExtensions && (
                  <>
                    <div className="my-1 border-t border-white/[0.06]" />
                    <button
                      type="button"
                      onClick={() => {
                        setShowExtensions(false);
                        onManageExtensions();
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-white/[0.08] flex items-center gap-2 text-neutral-300 hover:text-white"
                    >
                      <SettingsIcon className="w-3.5 h-3.5 text-neutral-400" />
                      <span>{t('ext.manage')}</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* Freedom RAM Control (FRC) HUD Button */}
        <button
          id="btn-frc-hud"
          type="button"
          data-panel-toggle="frc"
          onClick={onToggleFRCPopover || onOpenTaskManager}
          className={`flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium border active:scale-95 transition-all cursor-pointer ${
            isFRCPopoverOpen
              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 shadow-xs'
              : 'text-neutral-300 hover:text-white hover:bg-white/[0.08] border-white/[0.06]'
          }`}
          title={t('frc.hudTooltip')}
        >
          <Zap className={`w-3.5 h-3.5 ${
            memoryPressureLevel === 'critical'
              ? 'text-rose-400'
              : memoryPressureLevel === 'moderate'
              ? 'text-amber-400'
              : 'text-emerald-400'
          }`} />
          <span className="font-mono text-[11px] font-normal text-neutral-200">
            {browserRamMb !== undefined && browserRamMb > 0 ? browserRamMb : '...'} MB
          </span>
          <span className="hidden xl:inline text-[10px] text-neutral-400 font-mono">
            / {systemRamMb && systemRamMb > 0 ? Math.round(systemRamMb / 1024) : 16}GB
          </span>
        </button>

        {/* Downloads Button */}
        <button
          id="btn-open-downloads"
          type="button"
          data-panel-toggle="downloads"
          onClick={onOpenDownloads}
          className="relative w-7 h-7 flex items-center justify-center rounded-[var(--fb-radius-sm)] text-neutral-400 hover:text-white hover:bg-white/[0.08] active:scale-95 transition-all"
          title={t('nav.downloadsTooltip')}
        >
          <Download className="w-4 h-4" />
          {downloadsCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 bg-emerald-500 text-black text-[10px] font-bold rounded-full flex items-center justify-center shadow-xs">
              {downloadsCount}
            </span>
          )}
        </button>

        {/* Developer Tools Toggle */}
        <button
          id="btn-toggle-devtools"
          type="button"
          onClick={onToggleDevTools}
          className={`w-7 h-7 flex items-center justify-center rounded-[var(--fb-radius-sm)] transition-all active:scale-95 ${
            isDevToolsOpen
              ? 'text-emerald-400 bg-emerald-500/15 border border-emerald-500/30'
              : 'text-neutral-400 hover:text-white hover:bg-white/[0.08]'
          }`}
          title={t('nav.devToolsTooltip')}
        >
          <Terminal className="w-4 h-4" />
        </button>

        {/* Browser Main Menu */}
        <div className="relative">
          <button
            id="btn-main-menu"
            type="button"
            data-panel-toggle="menu"
            onClick={() => setShowMenu((v) => !v)}
            className="w-7 h-7 flex items-center justify-center rounded-[var(--fb-radius-sm)] text-neutral-400 hover:text-white hover:bg-white/[0.08] active:scale-95 transition-all border border-white/[0.06]"
            title={t('nav.mainMenu')}
          >
            <Menu className="w-4 h-4" />
          </button>

          {showMenu && (
            <div data-panel="menu" className={`absolute ${dock === 'left' ? 'left-0' : 'right-0'} ${popUp ? 'bottom-9' : 'top-9'} w-72 max-h-[calc(100vh-80px)] overflow-y-auto p-1.5 rounded-[var(--fb-radius-lg)] bg-[var(--fb-surface)] border border-[var(--fb-border)] shadow-[var(--fb-shadow-pop)] z-50 text-xs text-neutral-200 animate-fade-in`}>
              <button
                type="button"
                onClick={() => {
                  setShowMenu(false);
                  onHome();
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-white/[0.08] flex items-center justify-between text-neutral-300 hover:text-white transition-colors"
              >
                <span>{t('nav.newTab')}</span>
                <span className="ml-3 shrink-0 whitespace-nowrap text-[10px] font-mono text-neutral-500">Ctrl+T</span>
              </button>

              {onNewPrivateTab && (
                <button
                  id="menu-new-private-tab"
                  type="button"
                  onClick={() => {
                    setShowMenu(false);
                    onNewPrivateTab();
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-white/[0.08] flex items-center justify-between text-neutral-300 hover:text-white transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <VenetianMask className="w-3.5 h-3.5 text-neutral-400" />
                    <span>{t('incognito.newTab')}</span>
                  </span>
                  <span className="ml-3 shrink-0 whitespace-nowrap text-[10px] font-mono text-neutral-500">Ctrl+Shift+N</span>
                </button>
              )}

              {/* History Item */}
              {onOpenHistory && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMenu(false);
                    onOpenHistory();
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-white/[0.08] flex items-center justify-between text-neutral-300 hover:text-white transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <HistoryIcon className="w-3.5 h-3.5 text-neutral-400" />
                    <span>{t('nav.history')}</span>
                  </div>
                  <span className="ml-3 shrink-0 whitespace-nowrap text-[10px] font-mono text-neutral-500">Ctrl+H</span>
                </button>
              )}

              {/* Bookmarks Item */}
              {onOpenBookmarks && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMenu(false);
                    onOpenBookmarks();
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-white/[0.08] flex items-center justify-between text-neutral-300 hover:text-white transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <BookmarkIcon className="w-3.5 h-3.5 text-neutral-400" />
                    <span>{t('nav.bookmarksManager')}</span>
                  </div>
                  <span className="ml-3 shrink-0 whitespace-nowrap text-[10px] font-mono text-neutral-500">Ctrl+D</span>
                </button>
              )}

              {/* Find in Page Item */}
              {onToggleFind && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMenu(false);
                    onToggleFind();
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-white/[0.08] flex items-center justify-between text-neutral-300 hover:text-white transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <Search className="w-3.5 h-3.5 text-neutral-400" />
                    <span>{t('nav.findInPage')}</span>
                  </div>
                  <span className="ml-3 shrink-0 whitespace-nowrap text-[10px] font-mono text-neutral-500">Ctrl+F</span>
                </button>
              )}

              {onToggleReader && (
                <button
                  id="menu-reader"
                  type="button"
                  onClick={() => {
                    setShowMenu(false);
                    onToggleReader();
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-white/[0.08] flex items-center justify-between text-neutral-300 hover:text-white transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <BookOpen className="w-3.5 h-3.5 text-neutral-400" />
                    <span>{t('reader.title')}</span>
                  </span>
                  <span className="ml-3 shrink-0 whitespace-nowrap text-[10px] font-mono text-neutral-500">F9</span>
                </button>
              )}

              {onSearchTabs && (
                <button
                  id="menu-search-tabs"
                  type="button"
                  onClick={() => {
                    setShowMenu(false);
                    onSearchTabs();
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-white/[0.08] flex items-center justify-between text-neutral-300 hover:text-white transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <Search className="w-3.5 h-3.5 text-neutral-400" />
                    <span>{t('tabSearch.title')}</span>
                  </span>
                  <span className="ml-3 shrink-0 whitespace-nowrap text-[10px] font-mono text-neutral-500">Ctrl+Shift+A</span>
                </button>
              )}

              {onPrint && (
                <button
                  id="menu-print"
                  type="button"
                  onClick={() => {
                    setShowMenu(false);
                    onPrint();
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-white/[0.08] flex items-center justify-between text-neutral-300 hover:text-white transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <Printer className="w-3.5 h-3.5 text-neutral-400" />
                    <span>{t('nav.print')}</span>
                  </span>
                  <span className="ml-3 shrink-0 whitespace-nowrap text-[10px] font-mono text-neutral-500">Ctrl+P</span>
                </button>
              )}

              {onSavePdf && (
                <button
                  id="menu-save-pdf"
                  type="button"
                  onClick={() => {
                    setShowMenu(false);
                    onSavePdf();
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-white/[0.08] flex items-center justify-between text-neutral-300 hover:text-white transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <FileDown className="w-3.5 h-3.5 text-neutral-400" />
                    <span>{t('nav.savePdf')}</span>
                  </span>
                </button>
              )}

              <div className="my-1 border-t border-white/[0.06]" />

              {onToggleSplitView && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMenu(false);
                    onToggleSplitView();
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-white/[0.08] flex items-center justify-between text-neutral-300 hover:text-white transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <Columns2 className="w-3.5 h-3.5 text-neutral-400" />
                    <span>{t('nav.splitView')}</span>
                  </div>
                  <span className="ml-3 shrink-0 whitespace-nowrap text-[10px] font-mono text-neutral-500">{isSplitView ? t('nav.splitViewActive') : t('nav.splitViewOff')}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setShowMenu(false);
                  onNavigate('freedom://memory');
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-white/[0.08] flex items-center justify-between text-neutral-300 hover:text-white transition-colors"
              >
                <div className="flex items-center gap-2">
                  <Zap className="w-3.5 h-3.5 text-neutral-400" />
                  <span>{t('frc.menuItem')}</span>
                </div>
                <span className="ml-3 shrink-0 whitespace-nowrap text-[10px] font-mono text-neutral-500">RAM Control</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowMenu(false);
                  onOpenTaskManager();
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-white/[0.08] flex items-center justify-between text-neutral-300 hover:text-white transition-colors"
              >
                <div className="flex items-center gap-2">
                  <Activity className="w-3.5 h-3.5 text-neutral-400" />
                  <span>{t('nav.taskManager')}</span>
                </div>
                <span className="ml-3 shrink-0 whitespace-nowrap text-[10px] font-mono text-neutral-500">Shift+Esc</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowMenu(false);
                  onOpenDownloads();
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-white/[0.08] flex items-center justify-between text-neutral-300 hover:text-white transition-colors"
              >
                <div className="flex items-center gap-2">
                  <Download className="w-3.5 h-3.5 text-neutral-400" />
                  <span>{t('nav.downloads')}</span>
                </div>
                <span className="ml-3 shrink-0 whitespace-nowrap text-[10px] font-mono text-neutral-500">Ctrl+J</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowMenu(false);
                  onToggleDevTools();
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-white/[0.08] flex items-center justify-between text-neutral-300 hover:text-white transition-colors"
              >
                <div className="flex items-center gap-2">
                  <Terminal className="w-3.5 h-3.5 text-neutral-400" />
                  <span>{t('nav.devTools')}</span>
                </div>
                <span className="ml-3 shrink-0 whitespace-nowrap text-[10px] font-mono text-neutral-500">F12</span>
              </button>

              {privacyToggles && privacyToggles.length > 0 && (
                <>
                  <div className="my-1 border-t border-white/[0.06]" />
                  {privacyToggles.map((toggle) => (
                    <label
                      key={toggle.key}
                      className="w-full px-2.5 py-1.5 rounded-lg hover:bg-white/[0.08] flex items-center justify-between gap-3 text-neutral-300 hover:text-white transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <toggle.icon className="w-3.5 h-3.5 text-neutral-400" />
                        <span>{toggle.label}</span>
                      </span>
                      <input
                        type="checkbox"
                        checked={toggle.value}
                        onChange={() => onTogglePrivacy?.(toggle.key)}
                      />
                    </label>
                  ))}
                </>
              )}

              <div className="my-1 border-t border-white/[0.06]" />

              {onEditLayout && (
                <button
                  id="menu-edit-layout"
                  type="button"
                  onClick={() => {
                    setShowMenu(false);
                    onEditLayout();
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-white/[0.08] flex items-center gap-2 text-neutral-300 hover:text-white transition-colors"
                >
                  <Move className="w-3.5 h-3.5 text-neutral-400" />
                  <span>{t('layout.edit')}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setShowMenu(false);
                  onOpenSettings();
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-white/[0.08] flex items-center gap-2 text-neutral-300 hover:text-white transition-colors"
              >
                <SettingsIcon className="w-3.5 h-3.5 text-neutral-400" />
                <span>{t('nav.settings')}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowMenu(false);
                  onOpenAbout();
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-white/[0.08] flex items-center gap-2 text-neutral-200 transition-colors"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>{t('nav.about')}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
