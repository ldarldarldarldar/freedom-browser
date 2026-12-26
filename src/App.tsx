import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { TabBar } from './components/TabBar';
import { Navigation } from './components/Navigation';
import { StarCanvas } from './components/StarCanvas';
import { WebviewContainer } from './browser/WebviewContainer';
import { UpdateDialog } from './components/UpdateDialog';
import { DownloadDrawer } from './components/DownloadDrawer';
import { HistoryDrawer } from './components/HistoryDrawer';
import { BookmarksDrawer } from './components/BookmarksDrawer';
import { BookmarksBar } from './components/BookmarksBar';
import { FindInPageBar } from './components/FindInPageBar';
import { FRCPopover } from './components/FRCPopover';
import { BrowserTab, DownloadItem, Bookmark, FindInPageState } from './browser/types';
import { SystemStats } from './taskmanager/types';
import { BrowserSettings } from './settings/types';
import { DEFAULT_SETTINGS } from './settings/defaults';
import { cleanEngines } from './settings/searchEngines';
import { Sidebar, SidebarSection } from './components/Sidebar';
import { TabsOverview } from './components/TabsOverview';
import { DockDropOverlay, nearestEdge } from './components/DockDropOverlay';
import { LayoutEditBar } from './components/LayoutEditBar';
import { RESET_LAYOUT_EVENT } from './hooks/useDragOffset';
import { DockEdge } from './settings/types';
import { READER_VIEW, SearchEngineService } from './services/searchEngineService';
import { logger } from './services/loggerService';
import { nativeBridge } from './services/nativeBridge';
import { frcService } from './services/frcService';
import { HistoryService } from './services/historyService';
import { BookmarkService } from './services/bookmarkService';
import { SessionService } from './services/sessionService';
import { ZoomService } from './services/zoomService';
import { TabSortService, TabSortMode } from './services/tabSortService';
import {
  TabGroup,
  normalizeGroups,
  createGroup,
  addToGroup,
  removeFromGroup,
  ungroup,
  updateGroup,
  moveTab,
  moveTabToGroupStart,
  moveTabToEnd,
  moveGroup,
  insertIntoGroup,
  groupRange,
} from './services/tabGroupService';
import { FaviconService } from './services/faviconService';
import { SplitViewService, SplitViewState, SplitLayoutType } from './services/splitViewService';
import { SessionRestoreService } from './services/sessionRestoreService';
import { DOWNLOADS_KEY, clearLocalBrowsingData, clearAllBrowsingData } from './services/browsingDataService';
import { NEW_TAB_URL, newTabUrl, homepageUrl, startupUrl, alwaysKeepsTabs, closeAction } from './settings/startup';
import { CloseConfirmationModal } from './components/CloseConfirmationModal';
import { LeaveMode, LeavePageDialog } from './components/LeavePageDialog';
import { HttpAuthDialog } from './components/HttpAuthDialog';
import { OmniboxProvider } from './hooks/useOmnibox';
import { I18nProvider } from './i18n';
import { FileCode, AppWindow, ShieldCheck, ShieldBan, EyeOff, X } from 'lucide-react';
import { translate, normalizeLanguage, TranslationKey } from './i18n';
import type { ClosedTabEntry } from './browser/types';
import { cleanReaderPrefs } from './settings/reader';
import { migrateTheme } from './settings/themeMigration';
import { TabSearch } from './components/TabSearch';
import { usePanelManager, panelSetter, PanelProvider } from './hooks/usePanel';
import { lazyWindow } from './components/lazyWindow';

// Windows that are not on screen at startup are loaded when first opened
const TaskManagerModal = lazyWindow(() => import('./pages/TaskManagerModal').then((m) => m.TaskManagerModal));
const SettingsModal = lazyWindow(() => import('./pages/SettingsModal').then((m) => m.SettingsModal));
const AboutModal = lazyWindow(() => import('./pages/AboutModal').then((m) => m.AboutModal));
const DevToolsDrawer = lazyWindow(() => import('./components/DevToolsDrawer').then((m) => m.DevToolsDrawer));

const SETTINGS_KEY = 'freedom_browser_settings';

// Layout-independent letter shortcuts (physical key), so Ctrl+T/W/... work on Cyrillic layouts too
const keyIs = (e: KeyboardEvent, letter: string) =>
  e.code === `Key${letter.toUpperCase()}` || e.key.toLowerCase() === letter;

export default function App() {
  // Settings State
  const [settings, setSettings] = useState<BrowserSettings>(() => {
    try {
      const stored = localStorage.getItem(SETTINGS_KEY);
      if (!stored) return DEFAULT_SETTINGS;
      const storedSettings = JSON.parse(stored);
      const parsed = { ...DEFAULT_SETTINGS, ...storedSettings };
      // Settings of removed features (an old profile keeps them) are dropped, so saving never writes them back
      for (const key of Object.keys(parsed)) {
        if (!Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key)) delete (parsed as Record<string, unknown>)[key];
      }
      parsed.searchEngines = cleanEngines(parsed.searchEngines);
      // Bing and Ecosia were removed in 0.6.3, and the user can remove engines: fall back to one that exists
      if (!parsed.searchEngines.some((engine) => engine.id === parsed.defaultSearchEngine)) {
        parsed.defaultSearchEngine = parsed.searchEngines.some((engine) => engine.id === DEFAULT_SETTINGS.defaultSearchEngine)
          ? DEFAULT_SETTINGS.defaultSearchEngine
          : parsed.searchEngines[0].id;
      }
      // DuckDuckGo was the default before 0.6.5: move those profiles to Startpage once, later choices are respected
      if (!storedSettings.startpageDefaultApplied) {
        parsed.startpageDefaultApplied = true;
        if (parsed.defaultSearchEngine === 'duckduckgo') parsed.defaultSearchEngine = DEFAULT_SETTINGS.defaultSearchEngine;
      }
      parsed.readerView = cleanReaderPrefs(parsed.readerView);
      const migrated = migrateTheme(parsed, storedSettings.uiDesignVersion, localStorage.getItem('freedom_theme_before_vice'));
      // Left by the theme and the mini-game removed in 0.6.7-1
      for (const key of ['freedom_theme_before_vice', 'freedom_vicerun_best']) localStorage.removeItem(key);
      return migrated;
    } catch {
      return DEFAULT_SETTINGS;
    }
  });

  // Set while rendering: every address field below resolves what is typed with these engines
  SearchEngineService.configure(settings.searchEngines, normalizeLanguage(settings.language));

  // Tabs State: initialized from CLI URL argument, or restored from previous session, or fresh New Tab
  const [tabs, setTabs] = useState<BrowserTab[]>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const openUrl = params.get('openUrl');
      const tabCount = parseInt(params.get('tabCount') || '1', 10);

      // 1. Direct file/URL opening via CLI / Open With has highest priority
      if (openUrl) {
        return [
          {
            id: 'tab-1',
            title: SearchEngineService.extractDomain(openUrl),
            url: openUrl,
            displayUrl: SearchEngineService.formatDisplayUrl(openUrl),
            isLoading: false,
            canGoBack: false,
            canGoForward: false,
            isSuspended: false,
            lastActive: Date.now(),
            isCrashed: false,
            history: [openUrl],
            historyIndex: 0,
            zoomLevel: ZoomService.getZoomForUrl(openUrl),
            security: openUrl.startsWith('https://') || openUrl.startsWith('file://') ? 'secure' : 'insecure',
          },
        ];
      }

      // 2. Restore saved session from previous exit if available
      const savedSession = SessionRestoreService.getSavedSession();
      if (savedSession && Array.isArray(savedSession.tabs) && savedSession.tabs.length > 0) {
        return savedSession.tabs.map((t) => ({
          id: t.id,
          title: t.title || (t.url === 'freedom://newtab' ? 'New Tab' : SearchEngineService.extractDomain(t.url)),
          url: t.url,
          displayUrl: t.displayUrl || SearchEngineService.formatDisplayUrl(t.url),
          favicon: t.favicon,
          isLoading: false,
          canGoBack: (t.historyIndex || 0) > 0,
          canGoForward: (t.historyIndex || 0) < ((t.history?.length || 1) - 1),
          isSuspended: false,
          lastActive: Date.now(),
          isCrashed: false,
          history: t.history && t.history.length > 0 ? t.history : [t.url],
          historyIndex: typeof t.historyIndex === 'number' ? t.historyIndex : 0,
          zoomLevel: t.zoomLevel || ZoomService.getZoomForUrl(t.url),
          security: t.url.startsWith('https://') || t.url.startsWith('file://') ? 'secure' : (t.url.startsWith('freedom://') ? 'internal' : 'insecure'),
          isPinned: t.isPinned,
          groupId: typeof t.groupId === 'string' && t.groupId ? t.groupId : undefined,
        }));
      }

      // 3. Demo tab count argument if specified
      if (tabCount > 1) {
        const demoUrls = [
          'https://duckduckgo.com',
          'https://github.com',
          'https://wikipedia.org',
          'https://reddit.com',
          'https://news.ycombinator.com',
          'https://developer.mozilla.org',
          'https://archlinux.org',
          'https://kernel.org',
          'https://electronjs.org',
        ];
        const initialTabs: BrowserTab[] = [
          {
            id: 'tab-1',
            title: 'New Tab',
            url: 'freedom://newtab',
            displayUrl: 'freedom://newtab',
            isLoading: false,
            canGoBack: false,
            canGoForward: false,
            isSuspended: false,
            lastActive: Date.now(),
            isCrashed: false,
            history: ['freedom://newtab'],
            historyIndex: 0,
            zoomLevel: 100,
            security: 'internal',
          },
        ];
        for (let i = 2; i <= tabCount; i++) {
          const u = demoUrls[(i - 2) % demoUrls.length];
          initialTabs.push({
            id: `tab-${i}`,
            title: SearchEngineService.extractDomain(u),
            url: u,
            displayUrl: u,
            isLoading: false,
            canGoBack: false,
            canGoForward: false,
            isSuspended: false,
            lastActive: Date.now(),
            isCrashed: false,
            history: [u],
            historyIndex: 0,
            zoomLevel: 100,
            security: 'secure',
          });
        }
        return initialTabs;
      }
    } catch {}

    // 4. One tab: the New Tab page, or the home page (Settings → Main → On startup)
    const firstUrl = startupUrl(settings);
    return [
      {
        id: 'tab-1',
        title: firstUrl === NEW_TAB_URL ? 'New Tab' : SearchEngineService.extractDomain(firstUrl),
        url: firstUrl,
        displayUrl: firstUrl === NEW_TAB_URL ? firstUrl : SearchEngineService.formatDisplayUrl(firstUrl),
        isLoading: false,
        canGoBack: false,
        canGoForward: false,
        isSuspended: false,
        lastActive: Date.now(),
        isCrashed: false,
        history: [firstUrl],
        historyIndex: 0,
        zoomLevel: ZoomService.getZoomForUrl(firstUrl),
        security: firstUrl.startsWith('https://') || firstUrl.startsWith('file://') ? 'secure' : firstUrl.startsWith('freedom://') ? 'internal' : 'insecure',
      },
    ];
  });

  const [activeTabId, setActiveTabId] = useState<string>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('openUrl')) return 'tab-1';
      const saved = SessionRestoreService.getSavedSession();
      if (saved && saved.activeTabId && saved.tabs.some((t) => t.id === saved.activeTabId)) {
        return saved.activeTabId;
      }
      if (saved && saved.tabs && saved.tabs.length > 0) {
        return saved.tabs[0].id;
      }
    } catch {}
    return 'tab-1';
  });

  // Fullscreen state (F11 / HTML5 fullscreen for games/video)
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [fullscreenSite, setFullscreenSite] = useState<string | null>(null);
  const fullscreenNoticeTimer = useRef<number | undefined>(undefined);

  // Close & Session Restore Confirmation Modal state
  const [showCloseConfirmModal, setShowCloseConfirmModal] = useState(false);

  // Modals and Drawers
  // One panel or pop-up at a time (src/hooks/usePanel.tsx)
  const panels = usePanelManager();
  const activePanel = panels.active;
  const isTaskManagerOpen = activePanel === 'taskManager';
  const setIsTaskManagerOpen = useMemo(() => panelSetter('taskManager', panels.setActive), [panels.setActive]);
  const isSettingsOpen = activePanel === 'settings';
  const setIsSettingsOpen = useMemo(() => panelSetter('settings', panels.setActive), [panels.setActive]);
  // Layout edit mode: panels and New Tab elements can be moved only while it is on
  const [isEditingLayout, setIsEditingLayout] = useState(false);
  const isAboutOpen = activePanel === 'about';
  const setIsAboutOpen = useMemo(() => panelSetter('about', panels.setActive), [panels.setActive]);
  const [availableUpdate, setAvailableUpdate] = useState<FreedomUpdateInfo | null>(null);
  // "Later" holds for this run: the periodic check does not ask again about the same version
  const dismissedUpdateVersion = useRef<string | null>(null);
  const isDownloadsOpen = activePanel === 'downloads';
  const setIsDownloadsOpen = useMemo(() => panelSetter('downloads', panels.setActive), [panels.setActive]);
  const [isDevToolsOpen, setIsDevToolsOpen] = useState(false);
  const isHistoryOpen = activePanel === 'history';
  const setIsHistoryOpen = useMemo(() => panelSetter('history', panels.setActive), [panels.setActive]);
  const isTabsOverviewOpen = activePanel === 'tabsOverview';
  const setIsTabsOverviewOpen = useMemo(() => panelSetter('tabsOverview', panels.setActive), [panels.setActive]);
  const [settingsInitialTab, setSettingsInitialTab] = useState<string | undefined>(undefined);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem('freedom_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('freedom_sidebar_collapsed', isSidebarCollapsed ? '1' : '0');
    } catch {}
  }, [isSidebarCollapsed]);
  const isBookmarksOpen = activePanel === 'bookmarks';
  const setIsBookmarksOpen = useMemo(() => panelSetter('bookmarks', panels.setActive), [panels.setActive]);
  const isFRCPopoverOpen = activePanel === 'frc';
  const isTabSearchOpen = activePanel === 'tabSearch';
  const setIsTabSearchOpen = useMemo(() => panelSetter('tabSearch', panels.setActive), [panels.setActive]);
  const setIsFRCPopoverOpen = useMemo(() => panelSetter('frc', panels.setActive), [panels.setActive]);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [frcStats, setFrcStats] = useState<SystemStats | null>(() => frcService.getLatestStats());

  // Bookmarks State
  const [bookmarks, setBookmarks] = useState<Bookmark[]>(() => BookmarkService.getBookmarks());

  // Closed tabs count for TabBar restoration indicator
  const [closedTabsCount, setClosedTabsCount] = useState<number>(
    () => SessionService.getRecentlyClosed().length
  );

  // Tab groups (src/services/tabGroupService.ts), restored with the tabs of the saved session
  const [tabGroups, setTabGroups] = useState<TabGroup[]>(() => {
    try {
      if (new URLSearchParams(window.location.search).get('openUrl')) return [];
      return SessionRestoreService.getSavedSession()?.groups || [];
    } catch {
      return [];
    }
  });
  const tabGroupsRef = useRef(tabGroups);
  tabGroupsRef.current = tabGroups;

  // A group's tabs stay together; a group without tabs (its last tab closed) is gone
  useEffect(() => {
    const next = normalizeGroups(tabs, tabGroups);
    if (next.tabs !== tabs) setTabs(next.tabs);
    if (next.groups !== tabGroups) setTabGroups(next.groups);
  }, [tabs, tabGroups]);

  // Tab sorting mode state
  const [activeSortMode, setActiveSortMode] = useState<TabSortMode | 'none'>('none');

  // Split View state
  const [splitViewState, setSplitViewState] = useState<SplitViewState>(() => {
    const loaded = SplitViewService.loadState();
    return SplitViewService.validateState(loaded, tabs.map((t) => t.id));
  });

  // Persist Split View state changes
  useEffect(() => {
    SplitViewService.saveState(splitViewState);
  }, [splitViewState]);

  // Find in page state
  const [findState, setFindState] = useState<FindInPageState>({
    isOpen: false,
    text: '',
    activeMatchOrdinal: 0,
    numberOfMatches: 0,
  });

  // Downloads state: initialized from local history without fake preloaded entries
  const [downloads, setDownloads] = useState<DownloadItem[]>(() => {
    // "Clear browsing data on exit" also runs at startup, in case the last exit did not get to it
    if (settings.clearBrowsingDataOnExit) clearLocalBrowsingData();
    try {
      const saved = localStorage.getItem(DOWNLOADS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter((d: any) => d && d.id !== 'dl-1');
        }
      }
    } catch (e) {
      console.warn('Failed to parse downloads history:', e);
    }
    return [];
  });

  // Persist completed downloads
  useEffect(() => {
    try {
      // Incognito downloads stay in the panel until the browser closes, never in saved history
      const toSave = downloads.filter((d) => d.id !== 'dl-1' && d.state === 'completed' && !d.isPrivate);
      localStorage.setItem(DOWNLOADS_KEY, JSON.stringify(toSave));
    } catch (err) {
      console.warn('Failed to save downloads:', err);
    }
  }, [downloads]);

  // Disk verification: Ensure items shown in downloads actually exist on disk
  useEffect(() => {
    let isMounted = true;
    const verifyDiskFiles = async () => {
      if (downloads.length === 0) return;
      const verified = await nativeBridge.verifyDownloads(downloads);
      if (isMounted && verified.length !== downloads.length) {
        setDownloads(verified);
      }
    };
    verifyDiskFiles();
    return () => {
      isMounted = false;
    };
  }, [downloads.length]);

  // Query platform native default Downloads path on mount
  useEffect(() => {
    const initDefaultDir = async () => {
      const nativeDir = await nativeBridge.getDefaultDownloadDir();
      if (nativeDir && (settings.downloadsLocation === '~/Downloads' || !settings.downloadsLocation)) {
        setSettings((prev) => ({ ...prev, downloadsLocation: nativeDir }));
        nativeBridge.setDownloadDir(nativeDir);
      } else if (settings.downloadsLocation) {
        nativeBridge.setDownloadDir(settings.downloadsLocation);
      }
    };
    initDefaultDir();
    if (settings.language) {
      nativeBridge.setLanguage(settings.language);
    }
  }, []);

  // Synchronize dynamic settings changes with native backend
  useEffect(() => {
    if (settings.downloadsLocation) {
      nativeBridge.setDownloadDir(settings.downloadsLocation);
    }
  }, [settings.downloadsLocation]);

  useEffect(() => {
    if (settings.language) {
      nativeBridge.setLanguage(settings.language);
    }
  }, [settings.language]);

  // Persist Settings
  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      window.electronAPI?.flushUiStorage?.();
    } catch (err) {
      console.warn('Failed to save settings:', err);
    }
  }, [settings]);

  const activeTab = useMemo(() => {
    if (splitViewState.enabled && splitViewState.panes.length > 0) {
      const activePane =
        splitViewState.panes.find((p) => p.id === splitViewState.activePaneId) ||
        splitViewState.panes[0];
      const found = tabs.find((t) => t.id === activePane?.tabId);
      if (found) return found;
    }
    return tabs.find((t) => t.id === activeTabId) || tabs[0];
  }, [tabs, activeTabId, splitViewState]);

  // Freedom RAM Control (FRC) - Integrated Lifecycle, Telemetry & Dynamic Eviction Engine
  useEffect(() => {
    let isMounted = true;

    const runFRCExecutionCycle = async () => {
      try {
        const metricsData = await nativeBridge.getSystemMetrics(tabs.length);
        if (!isMounted || !metricsData) return;

        // Fetch non-duplicated per-tab webview physical memory
        const webviewsMem = await nativeBridge.getWebviewsMemory(tabs);

        setFrcStats(metricsData.stats);
        frcService.updateLatestStats(metricsData.stats, metricsData.processes || []);

        const frcConfig = frcService.getSettings();
        const now = Date.now();
        const pressurePct = metricsData.stats.memoryPressurePercent || metricsData.stats.systemRamPercent || 0;
        const isCriticalPressure = pressurePct >= (100 - frcConfig.critMemoryPercent);

        setTabs((prevTabs) => {
          let hasChanges = false;
          const updatedTabs = prevTabs.map((tab) => {
            const privateBytes = webviewsMem[tab.id] || tab.privateMemoryBytes;
            const updatedTab = privateBytes !== tab.privateMemoryBytes
              ? { ...tab, privateMemoryBytes: privateBytes }
              : tab;

            if (updatedTab.id === activeTabId) {
              if (updatedTab.lifecycleState !== 'active' || updatedTab.isSuspended) {
                hasChanges = true;
                return { ...updatedTab, lifecycleState: 'active' as const, isSuspended: false };
              }
              return updatedTab;
            }

            // Tabs in split view active panes are considered active
            const isInSplitActive =
              splitViewState.enabled &&
              splitViewState.panes.some((p) => p.tabId === updatedTab.id);

            if (isInSplitActive) {
              if (updatedTab.lifecycleState !== 'active') {
                hasChanges = true;
                return { ...updatedTab, lifecycleState: 'active' as const, isSuspended: false };
              }
              return updatedTab;
            }

            if (frcConfig.mode === 'unrestricted' || !frcConfig.enableAutoHibernation) {
              return updatedTab;
            }

            const nextState = frcService.evaluateTabLifecycle(updatedTab, activeTabId, now);
            if (nextState !== updatedTab.lifecycleState) {
              hasChanges = true;
              if (nextState === 'hibernated' && !updatedTab.isSuspended) {
                frcService.serializeTabSession(updatedTab);
                logger.log('INFO', 'MEMORY', `FRC-LIFE: Auto-hibernated tab '${updatedTab.title}' (idle timeout exceeded).`);
                return { ...updatedTab, lifecycleState: nextState, isSuspended: true };
              }
              if (nextState === 'frozen') {
                frcService.serializeTabSession(updatedTab);
                logger.log('INFO', 'MEMORY', `FRC-LIFE: Auto-frozen tab '${updatedTab.title}' (idle timeout exceeded, unmounting webview).`);
                return { ...updatedTab, lifecycleState: nextState };
              }
              return { ...updatedTab, lifecycleState: nextState };
            }

            return updatedTab;
          });

          // Pressure-driven cascade eviction (FRC-TRIM-01)
          if (isCriticalPressure && frcConfig.enableDynamicTrimming) {
            const candidates = frcService.getEvictionCandidates(updatedTabs, activeTabId, now);
            const eligible = candidates.filter((c) => !c.isGuarded);
            if (eligible.length > 0) {
              const topCandidate = eligible[0];
              const idx = updatedTabs.findIndex((t) => t.id === topCandidate.tabId);
              if (idx !== -1 && !updatedTabs[idx].isSuspended) {
                frcService.serializeTabSession(updatedTabs[idx]);
                updatedTabs[idx] = {
                  ...updatedTabs[idx],
                  isSuspended: true,
                  lifecycleState: 'hibernated',
                };
                hasChanges = true;
                logger.log('WARN', 'MEMORY', `FRC-TRIM: Cascade eviction hibernated tab '${topCandidate.tabTitle}' (Score: ${topCandidate.score}) under critical pressure (${pressurePct}%).`);
              }
            }
          }

          return hasChanges ? updatedTabs : prevTabs;
        });
      } catch (err) {
        console.warn('FRC cycle error:', err);
      }
    };

    runFRCExecutionCycle();
    const interval = setInterval(runFRCExecutionCycle, frcService.getSettings().pollingIntervalMs || 2500);

    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [tabs.length, activeTabId, splitViewState]);

  // Tab operations
  const handleSelectTab = useCallback((id: string) => {
    setSplitViewState((prev) => {
      if (!prev.enabled) return prev;
      if (id === prev.leftTabId) {
        return { ...prev, activePane: 'left' };
      }
      if (id === prev.rightTabId) {
        return { ...prev, activePane: 'right' };
      }
      return {
        ...prev,
        leftTabId: prev.activePane === 'left' ? id : prev.leftTabId,
        rightTabId: prev.activePane === 'right' ? id : prev.rightTabId,
      };
    });

    setActiveTabId(id);
    const session = frcService.getSerializedTabSession(id);
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id === id) {
          return {
            ...t,
            lastActive: Date.now(),
            isSuspended: false,
            lifecycleState: 'active' as const,
            accessCount: (t.accessCount || 0) + 1,
            url: session ? session.url : t.url,
            title: session ? session.title : t.title,
            favicon: session?.favicon || t.favicon,
          };
        }
        return t;
      })
    );
  }, []);

  // Incognito partition: in-memory (no "persist:" prefix), regenerated after the last private tab closes
  const incognitoPartitionRef = React.useRef<string | null>(null);
  const getIncognitoPartition = () => {
    if (!incognitoPartitionRef.current) {
      incognitoPartitionRef.current = `freedom-incognito-${Date.now().toString(36)}`;
    }
    return incognitoPartitionRef.current;
  };
  useEffect(() => {
    if (!tabs.some((t) => t.isPrivate)) incognitoPartitionRef.current = null;
  }, [tabs]);

  // What a new tab opens (Settings → Main → New tab page); a ref, so the callbacks below stay stable
  const newTabUrlRef = useRef(newTabUrl(settings));
  newTabUrlRef.current = newTabUrl(settings);

  const handleNewTab = useCallback((requestedUrl?: string, options?: { isPrivate?: boolean; background?: boolean; groupId?: string }) => {
    const targetUrl = requestedUrl ?? newTabUrlRef.current;
    const newId = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const isPrivate = Boolean(options?.isPrivate);
    const newTab: BrowserTab = {
      id: newId,
      isPrivate,
      // One shared in-memory session per incognito run; a fresh one once all private tabs are closed
      privatePartition: isPrivate ? getIncognitoPartition() : undefined,
      title: targetUrl === 'freedom://newtab' ? 'New Tab' : SearchEngineService.extractDomain(targetUrl),
      url: targetUrl,
      displayUrl: targetUrl,
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      isSuspended: false,
      lastActive: Date.now(),
      isCrashed: false,
      history: [targetUrl],
      historyIndex: 0,
      zoomLevel: ZoomService.getZoomForUrl(targetUrl),
      security: targetUrl.startsWith('https://') || targetUrl.startsWith('file://') ? 'secure' : 'internal',
    };

    const groupId = options?.groupId;
    setTabs((prev) => (groupId ? insertIntoGroup(prev, tabGroupsRef.current, newTab, groupId) : [...prev, newTab]));
    // Background tabs (Ctrl/middle click on a link) stay behind the current one
    if (options?.background) return;
    setActiveTabId(newId);

    // If Split View is active, route new tab into the active pane
    setSplitViewState((prev) => {
      if (!prev.enabled) return prev;
      return {
        ...prev,
        leftTabId: prev.activePane === 'left' ? newId : prev.leftTabId,
        rightTabId: prev.activePane === 'right' ? newId : prev.rightTabId,
      };
    });

    logger.log('INFO', 'RENDERER', `Created tab ${newId} with URL ${targetUrl}`);
  }, []);

  const handleOpenFile = useCallback(async () => {
    try {
      if ((window as any).electronAPI?.chooseFileToOpen) {
        const fileUrl = await (window as any).electronAPI.chooseFileToOpen();
        if (fileUrl) {
          handleNewTab(fileUrl);
        }
      }
    } catch (err) {
      console.warn('Failed to open file picker:', err);
    }
  }, [handleNewTab]);

  // ---- "Leave this page?" ----
  // Closing a tab or leaving its page first asks the page whether it has unsaved changes (electron/page-leave.cjs).
  // That takes a moment, so the action runs through a ref: with the tabs as they are by then.
  const [leavePrompt, setLeavePrompt] = useState<{ mode: LeaveMode; tabs: BrowserTab[]; requestId?: number; answer: (leave: boolean) => void } | null>(null);
  const leavePromptRef = useRef(leavePrompt);
  leavePromptRef.current = leavePrompt;
  const currentTabsRef = useRef(tabs);
  currentTabsRef.current = tabs;
  const contentsIdOf = (tabId: string): number | undefined => {
    try { return nativeBridge.getWebview(tabId)?.getWebContentsId?.() || undefined; } catch { return undefined; }
  };
  const tabOfContents = (webContentsId: number) => currentTabsRef.current.find((t) => contentsIdOf(t.id) === webContentsId);

  const guardLeave = useCallback(async (tabIds: string[], mode: LeaveMode, action: () => void) => {
    const api = window.electronAPI?.pageLeave;
    const pages = new Map<number, string>();
    for (const tabId of tabIds) {
      const contentsId = contentsIdOf(tabId);
      if (contentsId) pages.set(contentsId, tabId);
    }
    if (!api || pages.size === 0) return action();
    const unsaved = await api.check([...pages.keys()]).catch(() => [] as number[]);
    const unsavedTabs = unsaved.map((id) => currentTabsRef.current.find((t) => t.id === pages.get(id))).filter((t): t is BrowserTab => Boolean(t));
    if (unsavedTabs.length === 0) return action();
    // One question at a time: a second Ctrl+W while it is open does nothing
    if (leavePromptRef.current) return;
    if (unsavedTabs.length === 1) setActiveTabId(unsavedTabs[0].id);
    setLeavePrompt({
      mode,
      tabs: unsavedTabs,
      answer: async (leave) => {
        setLeavePrompt(null);
        if (!leave) return;
        if (mode === 'leave') await api.allow(unsaved).catch(() => false);
        action();
      },
    });
  }, []);

  // A navigation the page itself started waits in the main process for the answer
  useEffect(() => {
    const api = window.electronAPI;
    const offRequest = api?.on?.('page-leave-request', ({ requestId, webContentsId }: { requestId: number; webContentsId: number }) => {
      const tab = tabOfContents(webContentsId);
      if (!tab || leavePromptRef.current) {
        api.pageLeave?.answer(requestId, false);
        return;
      }
      setActiveTabId(tab.id);
      setLeavePrompt({
        mode: 'leave',
        tabs: [tab],
        requestId,
        answer: (leave) => {
          setLeavePrompt(null);
          api.pageLeave?.answer(requestId, leave);
        },
      });
    });
    const offDone = api?.on?.('page-leave-done', ({ requestId }: { requestId: number }) => {
      setLeavePrompt((prev) => (prev?.requestId === requestId ? null : prev));
    });
    return () => {
      offRequest?.();
      offDone?.();
    };
  }, []);

  // ---- Logins asked by sites (electron/http-auth.cjs): shown over the tab that needs one ----
  const [authRequests, setAuthRequests] = useState<HttpAuthRequest[]>([]);
  useEffect(() => {
    const offRequest = window.electronAPI?.on?.('http-auth-request', (request: HttpAuthRequest) => setAuthRequests((prev) => [...prev, request]));
    const offDone = window.electronAPI?.on?.('http-auth-done', ({ requestId }: { requestId: number }) =>
      setAuthRequests((prev) => prev.filter((r) => r.requestId !== requestId))
    );
    return () => {
      offRequest?.();
      offDone?.();
    };
  }, []);
  const authRequest = authRequests.find((r) => r.webContentsId === null || r.webContentsId === contentsIdOf(activeTabId));

  // ---- Printing and PDF ----
  const handlePageAction = useCallback(async (action: 'print' | 'save-pdf', tabId: string) => {
    const api = window.electronAPI;
    const tab = currentTabsRef.current.find((t) => t.id === tabId);
    const contentsId = contentsIdOf(tabId);
    const say = (key: TranslationKey, params?: Record<string, string>) => showNotice(translate(normalizeLanguage(languageRef.current), key, params), 'error');
    if (!api || !tab || !contentsId || tab.url.startsWith('freedom://')) return say('print.nothing');
    const result: { ok: boolean; canceled?: boolean; noPrinter?: boolean; error?: string; id?: string; path?: string; size?: number } | undefined = await (action === 'print' ? api.printTab?.(contentsId) : api.saveTabAsPdf?.(contentsId))?.catch((err: Error) => ({ ok: false, canceled: false, error: err.message }));
    if (!result || result.canceled) return;
    if (result.noPrinter) return say('print.noPrinter');
    if (!result.ok) return say(action === 'print' ? 'print.failed' : 'print.pdfFailed', { error: result.error || '' });
    if (result.path && result.id) {
      const file: DownloadItem = {
        id: result.id, isPrivate: tab.isPrivate, filename: result.path.split(/[\\/]/).pop() || 'page.pdf', url: tab.url, filepath: result.path,
        totalBytes: result.size || 0, receivedBytes: result.size || 0, state: 'completed', startTime: Date.now(), speedBps: 0,
      };
      setDownloads((prev) => [file, ...prev]);
      setIsDownloadsOpen(true);
    }
  }, []);
  const languageRef = useRef(settings.language);
  languageRef.current = settings.language;

  const closeTabNow = useCallback(
    (id: string) => {
      // The question before closing takes a moment: the tab may be gone already
      if (!tabs.some((t) => t.id === id)) return;
      // Destroy native WebKitGTK / WebView2 child webview if active
      nativeBridge.closeNativeTab(id);
      frcService.removeSerializedTabSession(id);

      // Handle Split View tab closing safely
      setSplitViewState((prev) => {
        if (!prev.enabled) return prev;
        if (id === prev.leftTabId || id === prev.rightTabId) {
          const remainingTabId = id === prev.leftTabId ? prev.rightTabId : prev.leftTabId;
          if (remainingTabId) {
            setActiveTabId(remainingTabId);
          }
          return {
            ...prev,
            enabled: false,
          };
        }
        return prev;
      });

      if (tabs.length === 1) {
        // If last tab is closed, reset it to new tab
        setTabs([
          {
            id: `tab-${Date.now()}`,
            title: 'New Tab',
            url: 'freedom://newtab',
            displayUrl: 'freedom://newtab',
            isLoading: false,
            canGoBack: false,
            canGoForward: false,
            isSuspended: false,
            lastActive: Date.now(),
            isCrashed: false,
            history: ['freedom://newtab'],
            historyIndex: 0,
            zoomLevel: ZoomService.getZoomForUrl('freedom://newtab'),
            security: 'internal',
          },
        ]);
        return;
      }

      const tabToClose = tabs.find((t) => t.id === id);
      if (tabToClose) {
        SessionService.recordClosedTab(tabToClose, Boolean(tabToClose.isPrivate));
        setClosedTabsCount(SessionService.getRecentlyClosed().length);
      }

      const index = tabs.findIndex((t) => t.id === id);
      const remaining = tabs.filter((t) => t.id !== id);
      setTabs(remaining);

      if (id === activeTabId) {
        const nextIndex = Math.max(0, index - 1);
        setActiveTabId(remaining[nextIndex].id);
      }
      logger.log('INFO', 'RENDERER', `Closed tab ${id}`);
    },
    [tabs, activeTabId]
  );
  const closeTabRef = useRef(closeTabNow);
  closeTabRef.current = closeTabNow;
  const handleCloseTab = useCallback((id: string) => void guardLeave([id], 'close', () => closeTabRef.current(id)), [guardLeave]);

  // Session Restore & Application Close Handlers
  // "Remember my choice" in the close dialog, or Settings → Main → When closing with open tabs
  const rememberCloseChoice = useCallback((action: 'save' | 'discard') => {
    const next = { ...settings, onCloseWithTabs: action };
    setSettings(next);
    // Written right away: the window closes before the effect that persists settings would run
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)); } catch {}
  }, [settings]);

  // History and the downloads list go with the window; cookies and site data are cleared by the main process
  const clearDataOnExit = settings.clearBrowsingDataOnExit;
  // Pop-up windows of sites close first: the user may keep one with unsaved changes, and then the browser stays open
  const afterPopups = useCallback(async (action: () => void) => {
    if ((await window.electronAPI?.closePopups?.().catch(() => true)) !== false) action();
  }, []);
  const closeKeepingTabs = useCallback(() => afterPopups(() => {
    setShowCloseConfirmModal(false);
    SessionRestoreService.saveSession(tabs, activeTabId, tabGroupsRef.current);
    if (clearDataOnExit) clearLocalBrowsingData();
    nativeBridge.forceClose();
  }), [tabs, activeTabId, clearDataOnExit]);

  const closeDiscardingTabs = useCallback(() => afterPopups(() => {
    setShowCloseConfirmModal(false);
    SessionRestoreService.clearSavedSession();
    if (clearDataOnExit) clearLocalBrowsingData();
    nativeBridge.forceClose();
  }), [clearDataOnExit]);

  const attemptCloseNow = useCallback(() => {
    // "Open the tabs of the last session" keeps them even when only the New Tab page is open
    const action = closeAction(settings);
    if (action === 'save') {
      closeKeepingTabs();
    } else if (action === 'discard' || !SessionRestoreService.hasRestorableTabs(tabs)) {
      closeDiscardingTabs();
    } else {
      setShowCloseConfirmModal(true);
    }
  }, [tabs, settings.onCloseWithTabs, settings.startupBehavior, closeKeepingTabs, closeDiscardingTabs]);
  const attemptCloseRef = useRef(attemptCloseNow);
  attemptCloseRef.current = attemptCloseNow;
  const guardQuit = useCallback((action: () => void) => void guardLeave(currentTabsRef.current.map((t) => t.id), 'quit', action), [guardLeave]);
  const handleAttemptClose = useCallback(() => guardQuit(() => attemptCloseRef.current()), [guardQuit]);

  // Settings → "Restart now": the open tabs come back when restoreTabsAfterRestart is on
  const relaunchNow = useCallback(() => {
    if (settings.restoreTabsAfterRestart || alwaysKeepsTabs(settings)) SessionRestoreService.saveSession(tabs, activeTabId, tabGroupsRef.current);
    else SessionRestoreService.clearSavedSession();
    if (settings.clearBrowsingDataOnExit) clearLocalBrowsingData();
    window.electronAPI?.relaunchApp?.();
  }, [tabs, activeTabId, settings.restoreTabsAfterRestart, settings.startupBehavior, settings.clearBrowsingDataOnExit]);
  const relaunchRef = useRef(relaunchNow);
  relaunchRef.current = relaunchNow;
  const handleRelaunch = useCallback(() => guardQuit(() => void afterPopups(() => relaunchRef.current())), [guardQuit]);

  const handleConfirmCloseWithoutSaving = useCallback((remember: boolean) => {
    if (remember) rememberCloseChoice('discard');
    closeDiscardingTabs();
  }, [rememberCloseChoice, closeDiscardingTabs]);

  const handleConfirmSaveAndClose = useCallback((remember: boolean) => {
    if (remember) rememberCloseChoice('save');
    closeKeepingTabs();
  }, [rememberCloseChoice, closeKeepingTabs]);

  const handleCancelClose = useCallback(() => {
    setShowCloseConfirmModal(false);
  }, []);

  useEffect(() => {
    return window.electronAPI?.on?.('update-available', (update: FreedomUpdateInfo) => {
      if (dismissedUpdateVersion.current !== update.version) setAvailableUpdate(update);
    });
  }, []);

  // Listen for native window close interception from Electron
  useEffect(() => {
    if ((window as any).electronAPI?.on) {
      const unsub = (window as any).electronAPI.on('request-app-close', () => {
        handleAttemptClose();
      });
      return unsub;
    }
  }, [handleAttemptClose]);

  // Listen for native fullscreen state changes from Electron / HTML5 fullscreen API
  useEffect(() => {
    nativeBridge.isFullScreen().then(setIsFullScreen);

    if ((window as any).electronAPI?.on) {
      const unsubFs = (window as any).electronAPI.on('window-fullscreen-change', (fs: boolean) => {
        setIsFullScreen(fs);
        if (!fs) setFullscreenSite(null);
      });
      const unsubHtmlFs = (window as any).electronAPI.on('webview-html-fullscreen', ({ site }: { site: string }) => {
        setFullscreenSite(site || '');
        window.clearTimeout(fullscreenNoticeTimer.current);
        fullscreenNoticeTimer.current = window.setTimeout(() => setFullscreenSite(null), 5000);
      });
      return () => {
        unsubFs();
        unsubHtmlFs();
        window.clearTimeout(fullscreenNoticeTimer.current);
      };
    }
  }, []);

  // A saved session opens once: cleared after startup unless the browser is set to always open the last tabs
  const keepsTabs = alwaysKeepsTabs(settings);
  useEffect(() => {
    if (!keepsTabs) SessionRestoreService.clearSavedSession();
  }, [keepsTabs]);

  // With "open the tabs of the last session" they are saved as they change, so a crash does not lose them
  useEffect(() => {
    if (!keepsTabs) return;
    const timer = window.setTimeout(() => {
      SessionRestoreService.saveSession(tabs, activeTabId, tabGroupsRef.current);
      window.electronAPI?.flushUiStorage?.();
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [keepsTabs, tabs, activeTabId, tabGroups]);

  const reopenClosed = useCallback((restored: ClosedTabEntry | null) => {
    if (!restored) return;
    setClosedTabsCount(SessionService.getRecentlyClosed().length);
    const newTab: BrowserTab = {
      id: `tab-${Date.now()}`,
      title: restored.title,
      url: restored.url,
      displayUrl: restored.url,
      favicon: restored.favicon,
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      isSuspended: false,
      lastActive: Date.now(),
      isCrashed: false,
      history: [restored.url],
      historyIndex: 0,
      zoomLevel: restored.zoomLevel || 100,
      security: restored.url.startsWith('https://') ? 'secure' : 'insecure',
    };
    // Back into its group while that group is still open
    const groupId = restored.groupId;
    setTabs((prev) => (groupId ? insertIntoGroup(prev, tabGroupsRef.current, newTab, groupId) : [...prev, newTab]));
    setActiveTabId(newTab.id);
  }, []);
  const handleRestoreClosedTab = useCallback(() => reopenClosed(SessionService.popRecentlyClosed()), [reopenClosed]);
  const handleReopenClosedTab = useCallback((id: string) => reopenClosed(SessionService.takeClosedTab(id)), [reopenClosed]);

  // A Word document view is bookmarked by the document's own address
  const isCurrentBookmarked = activeTab ? BookmarkService.isBookmarked(SearchEngineService.addressOf(activeTab.url)) : false;

  // A tab dropped on the bookmarks bar or into the bookmarks manager
  const [isTabDragging, setIsTabDragging] = useState(false);
  const handleBookmarkTab = useCallback(
    (tabId: string, folderId: string) => {
      const tab = tabs.find((t) => t.id === tabId);
      if (!tab || tab.url.startsWith('freedom://newtab')) return false;
      const added = BookmarkService.addBookmark(tab.title, SearchEngineService.addressOf(tab.url), tab.favicon, folderId);
      if (!added) return false;
      setBookmarks(BookmarkService.getBookmarks());
      showNotice(translate(normalizeLanguage(settings.language), 'bookmarks.tabAdded', { title: added.title }));
      return true;
    },
    [tabs, settings.language]
  );

  const handleToggleBookmark = useCallback(() => {
    if (!activeTab || activeTab.url.startsWith('freedom://newtab')) return;
    BookmarkService.toggleBookmark(activeTab.title, SearchEngineService.addressOf(activeTab.url), activeTab.favicon);
    setBookmarks(BookmarkService.getBookmarks());
  }, [activeTab]);

  // Short messages at the bottom of the window (bookmark import/export)
  const [notice, setNotice] = useState<{ id: number; text: string; tone: 'ok' | 'error' } | null>(null);
  const showNotice = useCallback((text: string, tone: 'ok' | 'error' = 'ok') => {
    setNotice({ id: Date.now(), text, tone });
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), notice.tone === 'error' ? 7000 : 4500);
    return () => clearTimeout(timer);
  }, [notice]);

  // Bookmarks bar folder chip → the manager opened on that folder
  const [bookmarksInitialFolder, setBookmarksInitialFolder] = useState<string | undefined>(undefined);
  const [bookmarkFolders, setBookmarkFolders] = useState(() => BookmarkService.getFolders());

  const handleZoomIn = useCallback(() => {
    if (!activeTab) return;
    const next = ZoomService.zoomIn(activeTab.zoomLevel, activeTab.url);
    setTabs((prev) => prev.map((t) => (t.id === activeTab.id ? { ...t, zoomLevel: next } : t)));
    nativeBridge.setWebviewZoom(activeTab.id, next / 100);
  }, [activeTab]);

  const handleZoomOut = useCallback(() => {
    if (!activeTab) return;
    const next = ZoomService.zoomOut(activeTab.zoomLevel, activeTab.url);
    setTabs((prev) => prev.map((t) => (t.id === activeTab.id ? { ...t, zoomLevel: next } : t)));
    nativeBridge.setWebviewZoom(activeTab.id, next / 100);
  }, [activeTab]);

  const handleResetZoom = useCallback(() => {
    if (!activeTab) return;
    ZoomService.resetZoom(activeTab.url);
    setTabs((prev) => prev.map((t) => (t.id === activeTab.id ? { ...t, zoomLevel: 100 } : t)));
    nativeBridge.setWebviewZoom(activeTab.id, 1.0);
  }, [activeTab]);

  const handleFind = useCallback(
    (text: string, forward: boolean = true, findNext: boolean = false) => {
      if (!activeTab) return;
      setFindState((prev) => ({ ...prev, text }));
      if (!text.trim()) {
        nativeBridge.stopFindInPage(activeTab.id, 'clearSelection');
        setFindState((prev) => ({ ...prev, activeMatchOrdinal: 0, numberOfMatches: 0 }));
        return;
      }
      nativeBridge.findInPage(activeTab.id, text, { forward, findNext });
    },
    [activeTab]
  );

  const handleCloseFind = useCallback(() => {
    if (activeTab) {
      nativeBridge.stopFindInPage(activeTab.id, 'clearSelection');
    }
    setFindState({
      isOpen: false,
      text: '',
      activeMatchOrdinal: 0,
      numberOfMatches: 0,
    });
  }, [activeTab]);

  const handleFoundInPage = useCallback(
    (result: { activeMatchOrdinal: number; numberOfMatches: number }) => {
      setFindState((prev) => ({
        ...prev,
        activeMatchOrdinal: result.activeMatchOrdinal,
        numberOfMatches: result.numberOfMatches,
      }));
    },
    []
  );

  const handleRemoveDownloadItem = useCallback((id: string) => {
    setDownloads((prev) => prev.filter((d) => d.id !== id));
  }, []);

  const activePageIdRef = useRef(activeTab?.id);
  activePageIdRef.current = activeTab?.id;
  const navigateNow = useCallback(
    (url: string, targetId?: string) => {
      const destId = targetId || activeTab?.id;
      if (!destId) return;

      const domain = SearchEngineService.extractDomain(url);
      const isInternal = url.startsWith('freedom://');
      const isNewTab = url === 'freedom://newtab';

      if (url === 'freedom://settings') {
        setIsSettingsOpen(true);
        return;
      }
      if (url === 'freedom://taskmanager') {
        setIsTaskManagerOpen(true);
        return;
      }
      if (url === 'freedom://downloads') {
        setIsDownloadsOpen(true);
        return;
      }
      if (url === 'freedom://about') {
        setIsAboutOpen(true);
        return;
      }

      // If tab is already on New Tab page, clicking Home keeps title as 'New Tab' without redundant reload
      const currentTab = tabs.find((t) => t.id === destId);
      if (isNewTab && currentTab && currentTab.url === 'freedom://newtab') {
        if (currentTab.title !== 'New Tab' || currentTab.favicon) {
          setTabs((prev) =>
            prev.map((t) =>
              t.id === destId ? { ...t, title: 'New Tab', displayUrl: 'freedom://newtab', favicon: undefined } : t
            )
          );
        }
        return;
      }

      if (!isInternal) nativeBridge.navigateNative(destId, url);

      setTabs((prev) =>
        prev.map((t) => {
          if (t.id === destId) {
            const nextHistory = [...t.history.slice(0, t.historyIndex + 1), url];
            const siteZoom = ZoomService.getZoomForUrl(url);
            return {
              ...t,
              url,
              displayUrl: url,
              title: isNewTab ? 'New Tab' : url === 'freedom://memory' ? 'Process Diagnostics (FRC)' : isInternal ? 'Freedom Tab' : domain,
              favicon: isInternal ? undefined : t.favicon,
              isLoading: !isInternal,
              isSuspended: false,
              isCrashed: false,
              history: nextHistory,
              historyIndex: nextHistory.length - 1,
              canGoBack: nextHistory.length > 1,
              canGoForward: false,
              lastActive: Date.now(),
              zoomLevel: siteZoom,
              security: isInternal ? 'internal' : url.startsWith('https://') ? 'secure' : 'insecure',
            };
          }
          return t;
        })
      );
      logger.log('INFO', 'NETWORK', `Navigated tab ${destId} to ${url}`);
    },
    [activeTab, tabs]
  );
  const navigateRef = useRef(navigateNow);
  navigateRef.current = navigateNow;
  const handleNavigate = useCallback((url: string, targetId?: string) => {
    const destId = targetId || activePageIdRef.current;
    if (!destId) return;
    const here = currentTabsRef.current.find((t) => t.id === destId)?.url || '';
    const opensWindow = /^freedom:\/\/(settings|taskmanager|downloads|about)$/.test(url);
    const samePage = url.includes('#') && url.split('#')[0] === here.split('#')[0];
    if (opensWindow || samePage) navigateRef.current(url, destId);
    else void guardLeave([destId], 'leave', () => navigateRef.current(url, destId));
  }, [guardLeave]);

  // Reader view: offered when the page looks like an article, F9 tries it on any page
  const isReaderView = Boolean(activeTab?.url.startsWith(READER_VIEW));
  const [articleAt, setArticleAt] = useState('');
  useEffect(() => {
    const api = window.electronAPI?.reader;
    if (!api || !activeTab || activeTab.isLoading || activeTab.isSuspended || !/^https?:/.test(activeTab.url)) return;
    const { id, url } = activeTab;
    let cancelled = false;
    let timer = 0;
    const check = async (retries: number) => {
      const contentsId = contentsIdOf(id);
      const found = contentsId ? await api.check(contentsId).catch(() => false) : false;
      if (cancelled) return;
      if (found) setArticleAt(`${id} ${url}`);
      // Many sites draw the text after the page has loaded
      else if (retries > 0) timer = window.setTimeout(() => void check(retries - 1), 1500);
    };
    void check(2);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [activeTab?.id, activeTab?.url, activeTab?.isLoading, activeTab?.isSuspended]);
  const readerState = isReaderView ? 'on' as const : activeTab && articleAt === `${activeTab.id} ${activeTab.url}` ? 'available' as const : 'off' as const;

  const readerBusyRef = useRef(false);
  const handleToggleReader = useCallback(async (tabId?: string) => {
    const api = window.electronAPI?.reader;
    const tab = currentTabsRef.current.find((t) => t.id === (tabId || activePageIdRef.current));
    const contentsId = tab && contentsIdOf(tab.id);
    if (!api || !tab || readerBusyRef.current) return;
    if (contentsId && tab.url.startsWith(READER_VIEW)) return void api.close(contentsId).catch(() => false);
    readerBusyRef.current = true;
    const view = contentsId && /^https?:/.test(tab.url) ? await api.open(contentsId).catch(() => null) : null;
    readerBusyRef.current = false;
    if (view) handleNavigate(view, tab.id);
    else showNotice(translate(normalizeLanguage(languageRef.current), 'reader.nothing'), 'error');
  }, [handleNavigate]);
  useEffect(() => {
    window.electronAPI?.reader?.setPrefs(settings.readerView).catch(() => false);
  }, [settings.readerView]);

  const backNow = useCallback(async () => {
    if (!activeTab) return;
    if (activeTab.url.startsWith('freedom://')) return;
    const wentBack = await nativeBridge.goBackNative(activeTab.id);
    if (wentBack) return;
    // Webview has no earlier entry: return to the internal page (e.g. New Tab) the site was opened from
    const prevUrl = activeTab.history[activeTab.historyIndex - 1];
    if (!prevUrl || !prevUrl.startsWith('freedom://')) return;
    setTabs((prev) =>
      prev.map((t) =>
        t.id === activeTab.id
          ? {
              ...t,
              url: prevUrl,
              displayUrl: prevUrl,
              title: prevUrl === 'freedom://newtab' ? 'New Tab' : prevUrl === 'freedom://memory' ? 'Process Diagnostics (FRC)' : 'Freedom Tab',
              favicon: undefined,
              isLoading: false,
              historyIndex: t.historyIndex - 1,
              canGoBack: t.historyIndex - 1 > 0,
              canGoForward: false,
              security: 'internal',
            }
          : t
      )
    );
  }, [activeTab]);
  const backRef = useRef(backNow);
  backRef.current = backNow;
  const handleBack = useCallback(() => {
    if (activePageIdRef.current) void guardLeave([activePageIdRef.current], 'leave', () => backRef.current());
  }, [guardLeave]);

  const forwardNow = useCallback(() => {
    if (!activeTab) return;
    if (!activeTab.url.startsWith('freedom://')) {
      nativeBridge.goForwardNative(activeTab.id);
    }
  }, [activeTab]);
  const forwardRef = useRef(forwardNow);
  forwardRef.current = forwardNow;
  const handleForward = useCallback(() => {
    if (activePageIdRef.current) void guardLeave([activePageIdRef.current], 'leave', () => forwardRef.current());
  }, [guardLeave]);

  const reloadNow = useCallback(() => {
    if (!activeTab) return;
    if (!activeTab.url.startsWith('freedom://')) {
      nativeBridge.reloadNative(activeTab.id);
    }
    setTabs((prev) =>
      prev.map((t) =>
        t.id === activeTab.id ? { ...t, isLoading: true, isCrashed: false, isSuspended: false } : t
      )
    );
    setTimeout(() => {
      setTabs((prev) =>
        prev.map((t) => (t.id === activeTab.id ? { ...t, isLoading: false } : t))
      );
    }, 600);
  }, [activeTab]);
  const reloadRef = useRef(reloadNow);
  reloadRef.current = reloadNow;
  const handleReload = useCallback(() => {
    if (activePageIdRef.current) void guardLeave([activePageIdRef.current], 'leave', () => reloadRef.current());
  }, [guardLeave]);

  const handleHardReload = useCallback(() => {
    const tabId = activePageIdRef.current;
    if (tabId) void guardLeave([tabId], 'leave', () => nativeBridge.reloadTab(tabId, true));
  }, [guardLeave]);

  const handleWakeTab = useCallback((tabId: string) => {
    const session = frcService.getSerializedTabSession(tabId);
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id === tabId) {
          return {
            ...t,
            isSuspended: false,
            lifecycleState: 'active' as const,
            lastActive: Date.now(),
            accessCount: (t.accessCount || 0) + 1,
            url: session ? session.url : t.url,
            title: session ? session.title : t.title,
            favicon: session?.favicon || t.favicon,
          };
        }
        return t;
      })
    );
    logger.log('INFO', 'MEMORY', `FRC-LIFE: Restored hibernated tab ${tabId}.`);
  }, []);

  const handleHibernateTab = useCallback((tabId: string) => {
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id === tabId) {
          frcService.serializeTabSession(t);
          logger.log('INFO', 'MEMORY', `FRC-LIFE: Hibernated tab '${t.title}' (${t.id}).`);
          return {
            ...t,
            lifecycleState: 'hibernated' as const,
            isSuspended: true,
          };
        }
        return t;
      })
    );
  }, []);

  const handleTerminateTab = useCallback((tabId: string) => {
    setTabs((prev) =>
      prev.map((t) =>
        t.id === tabId
          ? { ...t, isCrashed: true, crashReason: 'Manually terminated via Freedom Task Manager' }
          : t
      )
    );
    logger.log('WARN', 'RENDERER', `Process for tab ${tabId} was terminated by user.`);
  }, []);

  const handleSuspendTab = useCallback((tabId: string) => {
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id === tabId) {
          frcService.serializeTabSession(t);
          return { ...t, isSuspended: true, lifecycleState: 'hibernated' as const };
        }
        return t;
      })
    );
    logger.log('INFO', 'MEMORY', `Tab ${tabId} suspended manually.`);
  }, []);

  const handleSuspendTabs = useCallback((tabIds: string[]) => {
    const idSet = new Set(tabIds);
    setTabs((prev) =>
      prev.map((t) => {
        if (idSet.has(t.id) && !t.url.startsWith('freedom://')) {
          frcService.serializeTabSession(t);
          return { ...t, isSuspended: true, lifecycleState: 'hibernated' as const };
        }
        return t;
      })
    );
    logger.log('INFO', 'MEMORY', `Suspended ${tabIds.length} tabs to reclaim RAM.`);
  }, []);

  const handleDuplicateTab = useCallback(
    (tabId: string) => {
      const sourceTab = tabs.find((t) => t.id === tabId);
      if (!sourceTab) return;
      const newId = `tab-${Date.now()}`;
      const newTab: BrowserTab = {
        ...sourceTab,
        id: newId,
        isLoading: false,
        isSuspended: false,
        lastActive: Date.now(),
        history: [...sourceTab.history],
      };
      const index = tabs.findIndex((t) => t.id === tabId);
      const updated = [...tabs];
      updated.splice(index + 1, 0, newTab);
      setTabs(updated);
      setActiveTabId(newId);
      logger.log('INFO', 'RENDERER', `Duplicated tab ${tabId} as ${newId}`);
    },
    [tabs]
  );

  const closeTabsFromSiteNow = useCallback(
    (hostname: string) => {
      const target = TabSortService.extractHostname(hostname).toLowerCase();
      const matchingTabs = tabs.filter(
        (t) => TabSortService.extractHostname(t.url).toLowerCase() === target
      );
      const remaining = tabs.filter(
        (t) => TabSortService.extractHostname(t.url).toLowerCase() !== target
      );

      if (remaining.length === 0) {
        // All tabs belong to this site: keep exactly 1 New Tab, never close the last tab
        const [keepTab, ...closeTabs] = matchingTabs;
        closeTabs.forEach((t) => {
          nativeBridge.closeNativeTab(t.id);
          SessionService.recordClosedTab(t, Boolean(t.isPrivate));
        });
        setClosedTabsCount(SessionService.getRecentlyClosed().length);

        const singleTab: BrowserTab = {
          ...keepTab,
          title: 'New Tab',
          url: 'freedom://newtab',
          displayUrl: 'freedom://newtab',
          isLoading: false,
          isSuspended: false,
          isCrashed: false,
          history: ['freedom://newtab'],
          historyIndex: 0,
        };

        setTabs([singleTab]);
        setActiveTabId(singleTab.id);
        logger.log('INFO', 'RENDERER', `Closed tabs from site ${hostname}, left exactly 1 New Tab`);
        return;
      }

      matchingTabs.forEach((t) => {
        nativeBridge.closeNativeTab(t.id);
        SessionService.recordClosedTab(t, false);
      });
      setClosedTabsCount(SessionService.getRecentlyClosed().length);

      setTabs(remaining);
      if (!remaining.some((t) => t.id === activeTabId)) {
        setActiveTabId(remaining[0].id);
      }
      logger.log('INFO', 'RENDERER', `Closed all tabs from site: ${hostname}`);
    },
    [tabs, activeTabId]
  );
  const closeTabsFromSiteRef = useRef(closeTabsFromSiteNow);
  closeTabsFromSiteRef.current = closeTabsFromSiteNow;
  const handleCloseTabsFromSite = useCallback((hostname: string) => {
    const target = TabSortService.extractHostname(hostname).toLowerCase();
    const ids = currentTabsRef.current.filter((t) => TabSortService.extractHostname(t.url).toLowerCase() === target).map((t) => t.id);
    void guardLeave(ids, 'close', () => closeTabsFromSiteRef.current(hostname));
  }, [guardLeave]);

  const closeOtherTabsNow = useCallback(
    (tabId: string) => {
      const toClose = tabs.filter((t) => t.id !== tabId);
      toClose.forEach((t) => {
        nativeBridge.closeNativeTab(t.id);
        SessionService.recordClosedTab(t, false);
      });
      setClosedTabsCount(SessionService.getRecentlyClosed().length);

      const remaining = tabs.filter((t) => t.id === tabId);
      if (remaining.length > 0) {
        setTabs(remaining);
        setActiveTabId(remaining[0].id);
        logger.log('INFO', 'RENDERER', `Closed other tabs, kept ${tabId}`);
      }
    },
    [tabs]
  );
  const closeOtherTabsRef = useRef(closeOtherTabsNow);
  closeOtherTabsRef.current = closeOtherTabsNow;
  const handleCloseOtherTabs = useCallback((tabId: string) => {
    void guardLeave(currentTabsRef.current.filter((t) => t.id !== tabId).map((t) => t.id), 'close', () => closeOtherTabsRef.current(tabId));
  }, [guardLeave]);

  const closeTabsToRightNow = useCallback(
    (tabId: string) => {
      const index = tabs.findIndex((t) => t.id === tabId);
      if (index === -1) return;
      const toClose = tabs.slice(index + 1);
      toClose.forEach((t) => {
        nativeBridge.closeNativeTab(t.id);
        SessionService.recordClosedTab(t, false);
      });
      setClosedTabsCount(SessionService.getRecentlyClosed().length);

      const remaining = tabs.slice(0, index + 1);
      setTabs(remaining);
      if (!remaining.some((t) => t.id === activeTabId)) {
        setActiveTabId(tabId);
      }
      logger.log('INFO', 'RENDERER', `Closed tabs to the right of ${tabId}`);
    },
    [tabs, activeTabId]
  );
  const closeTabsToRightRef = useRef(closeTabsToRightNow);
  closeTabsToRightRef.current = closeTabsToRightNow;
  const handleCloseTabsToRight = useCallback((tabId: string) => {
    const list = currentTabsRef.current;
    void guardLeave(list.slice(list.findIndex((t) => t.id === tabId) + 1).map((t) => t.id), 'close', () => closeTabsToRightRef.current(tabId));
  }, [guardLeave]);

  const handleReloadTab = useCallback(
    (tabId: string) => {
      if (tabId === activeTabId) {
        handleReload();
      } else {
        void guardLeave([tabId], 'leave', () => nativeBridge.reloadTab(tabId));
      }
    },
    [activeTabId, handleReload]
  );

  // Speaker icon: the main process reports audio per webContents, matched here to the tab's <webview>
  const tabsForAudioRef = useRef(tabs);
  tabsForAudioRef.current = tabs;
  useEffect(() => {
    return window.electronAPI?.on?.('webview-audio-state', ({ webContentsId, audible }: { webContentsId: number; audible: boolean }) => {
      const tab = tabsForAudioRef.current.find((t) => {
        try { return nativeBridge.getWebview(t.id)?.getWebContentsId?.() === webContentsId; } catch { return false; }
      });
      if (!tab || Boolean(tab.isAudioPlaying) === audible) return;
      setTabs((prev) => prev.map((t) => (t.id === tab.id ? { ...t, isAudioPlaying: audible } : t)));
    });
  }, []);

  // Blocked pop-up icon in the address bar: the main process keeps the list per tab and sends it on every change
  useEffect(() => {
    return window.electronAPI?.on?.('webview-popups-blocked', ({ webContentsId, urls }: { webContentsId: number; urls: string[] }) => {
      const tab = tabsForAudioRef.current.find((t) => {
        try { return nativeBridge.getWebview(t.id)?.getWebContentsId?.() === webContentsId; } catch { return false; }
      });
      if (!tab) return;
      setTabs((prev) => prev.map((t) => (t.id === tab.id ? { ...t, blockedPopups: Array.isArray(urls) ? urls : [] } : t)));
    });
  }, []);

  const handleToggleMuteTab = useCallback((tabId: string) => {
    setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, isMuted: !t.isMuted } : t)));
  }, []);

  const handlePictureInPicture = useCallback((tabId: string) => {
    try {
      const id = nativeBridge.getWebview(tabId)?.getWebContentsId?.();
      if (id) window.electronAPI?.pictureInPicture?.(id);
    } catch {}
  }, []);

  // ---- Tab groups ----
  const applyGroups = useCallback(
    (fn: (t: BrowserTab[], g: TabGroup[]) => { tabs: BrowserTab[]; groups: TabGroup[] }) => {
      const next = fn(tabs, tabGroups);
      if (next.tabs !== tabs) setTabs(next.tabs);
      if (next.groups !== tabGroups) setTabGroups(next.groups);
    },
    [tabs, tabGroups]
  );

  const handleCreateGroup = useCallback(
    (tabIds: string[]) => applyGroups((t, g) => createGroup(t, g, tabIds)),
    [applyGroups]
  );
  const handleAddToGroup = useCallback(
    (tabIds: string[], groupId: string) => applyGroups((t, g) => addToGroup(t, g, tabIds, groupId)),
    [applyGroups]
  );
  const handleRemoveFromGroup = useCallback(
    (tabIds: string[]) => applyGroups((t, g) => removeFromGroup(t, g, tabIds)),
    [applyGroups]
  );
  const handleUngroup = useCallback(
    (groupId: string) => applyGroups((t, g) => ungroup(t, g, groupId)),
    [applyGroups]
  );
  const handleUpdateGroup = useCallback((groupId: string, patch: Partial<Pick<TabGroup, 'title' | 'color'>>) => {
    setTabGroups((prev) => updateGroup(prev, groupId, patch));
  }, []);
  const handleMoveTab = useCallback(
    (tabId: string, targetId: string, side: 'before' | 'after') => applyGroups((t, g) => moveTab(t, g, tabId, targetId, side)),
    [applyGroups]
  );
  const handleMoveTabToEnd = useCallback(
    (tabId: string) => applyGroups((t, g) => moveTabToEnd(t, g, tabId)),
    [applyGroups]
  );
  const handleMoveTabToGroup = useCallback(
    (tabId: string, groupId: string) => applyGroups((t, g) => moveTabToGroupStart(t, g, tabId, groupId)),
    [applyGroups]
  );
  const handleMoveGroup = useCallback(
    (groupId: string, targetId: string, side: 'before' | 'after') => applyGroups((t, g) => moveGroup(t, g, groupId, targetId, side)),
    [applyGroups]
  );
  const handleNewTabInGroup = useCallback((groupId: string) => {
    setTabGroups((prev) => updateGroup(prev, groupId, { collapsed: false }));
    handleNewTab(undefined, { groupId });
  }, [handleNewTab]);

  // Collapsing the group of the active tab first moves to the nearest tab outside it (a new one if there is none)
  const handleToggleGroupCollapsed = useCallback(
    (groupId: string) => {
      const group = tabGroups.find((g) => g.id === groupId);
      if (!group) return;
      if (!group.collapsed && activeTab?.groupId === groupId) {
        const range = groupRange(tabs, groupId);
        const outside = range ? tabs[range[1] + 1] || tabs[range[0] - 1] : undefined;
        if (outside) setActiveTabId(outside.id);
        else handleNewTab();
      }
      setTabGroups((prev) => updateGroup(prev, groupId, { collapsed: !group.collapsed }));
    },
    [tabGroups, tabs, activeTab?.groupId, handleNewTab]
  );

  // The active tab never hides in a collapsed group (Ctrl+Tab, a link, closing the tab before it)
  useEffect(() => {
    const groupId = activeTab?.groupId;
    if (groupId && tabGroups.some((g) => g.id === groupId && g.collapsed)) {
      setTabGroups((prev) => updateGroup(prev, groupId, { collapsed: false }));
    }
  }, [activeTab?.groupId, tabGroups]);

  const closeGroupNow = useCallback(
    (groupId: string) => {
      const toClose = tabs.filter((t) => t.groupId === groupId);
      if (toClose.length === 0) return;
      const closing = new Set(toClose.map((t) => t.id));
      toClose.forEach((t) => {
        nativeBridge.closeNativeTab(t.id);
        frcService.removeSerializedTabSession(t.id);
        SessionService.recordClosedTab(t, Boolean(t.isPrivate));
      });
      setClosedTabsCount(SessionService.getRecentlyClosed().length);
      setSplitViewState((prev) =>
        prev.enabled && prev.panes.some((p) => p.tabId && closing.has(p.tabId)) ? { ...prev, enabled: false } : prev
      );
      const range = groupRange(tabs, groupId);
      const remaining = tabs.filter((t) => !closing.has(t.id));
      if (remaining.length === 0) {
        setTabs([]);
        handleNewTab(NEW_TAB_URL);
      } else {
        setTabs(remaining);
        if (closing.has(activeTabId)) {
          const nextIndex = range ? Math.min(range[0], remaining.length - 1) : 0;
          setActiveTabId(remaining[nextIndex].id);
        }
      }
      logger.log('INFO', 'RENDERER', `Closed tab group ${groupId} (${toClose.length} tabs)`);
    },
    [tabs, activeTabId, handleNewTab]
  );
  const closeGroupRef = useRef(closeGroupNow);
  closeGroupRef.current = closeGroupNow;
  const handleCloseGroup = useCallback((groupId: string) => {
    void guardLeave(currentTabsRef.current.filter((t) => t.groupId === groupId).map((t) => t.id), 'close', () => closeGroupRef.current(groupId));
  }, [guardLeave]);

  const handleSortTabs = useCallback(
    async (mode: TabSortMode) => {
      setActiveSortMode(mode);
      if (mode === 'site') {
        setTabs((prev) => TabSortService.groupBySite(prev));
        logger.log('INFO', 'RENDERER', 'Tabs organized by site');
      } else if (mode === 'ram') {
        try {
          const ramMap = await nativeBridge.getWebviewsMemory(tabs);
          setTabs((prev) => TabSortService.sortByRam(prev, ramMap));
          logger.log('INFO', 'MEMORY', 'Tabs sorted by actual RAM usage');
        } catch (err) {
          console.warn('Failed to sort tabs by RAM:', err);
        }
      } else if (mode === 'duplicates') {
        setTabs((prev) => {
          const { sortedTabs } = TabSortService.groupDuplicates(prev);
          return sortedTabs;
        });
        logger.log('INFO', 'RENDERER', 'Duplicate tabs grouped together');
      } else if (mode === 'title') {
        setTabs((prev) => TabSortService.sortByTitle(prev));
        logger.log('INFO', 'RENDERER', 'Tabs sorted alphabetically by title');
      }
    },
    [tabs]
  );

  // Split View Handlers
  const handleToggleSplitView = useCallback(() => {
    setSplitViewState((prev) => {
      if (prev.enabled) {
        return { ...prev, enabled: false };
      }
      const p1Id = activeTab?.id || tabs[0]?.id || `tab-${Date.now()}`;
      let p2Tab = tabs.find((t) => t.id !== p1Id);
      let p2Id = p2Tab?.id;
      if (!p2Id) {
        const newRightTabId = `tab-${Date.now()}`;
        const newTab: BrowserTab = {
          id: newRightTabId,
          title: 'New Tab',
          url: 'freedom://newtab',
          displayUrl: 'freedom://newtab',
          isLoading: false,
          canGoBack: false,
          canGoForward: false,
          isSuspended: false,
          lastActive: Date.now(),
          isCrashed: false,
          history: ['freedom://newtab'],
          historyIndex: 0,
          zoomLevel: ZoomService.getZoomForUrl('freedom://newtab'),
          security: 'internal',
        };
        setTabs((tList) => [...tList, newTab]);
        p2Id = newRightTabId;
      }

      const panes = [
        { id: 'pane-1', tabId: p1Id },
        { id: 'pane-2', tabId: p2Id },
      ];

      return {
        enabled: true,
        panes,
        activePaneId: 'pane-2',
        layout: '2-vertical',
        dividerPositions: SplitViewService.getDefaultDividers('2-vertical'),
        leftTabId: p1Id,
        rightTabId: p2Id,
        activePane: 'right',
        dividerPosition: 50,
      };
    });
  }, [activeTab, tabs]);

  const handleOpenInSplitView = useCallback(
    (targetTabId: string) => {
      setSplitViewState((prev) => {
        if (!prev.enabled || prev.panes.length < 2) {
          const p1Id =
            activeTabId === targetTabId
              ? tabs.find((t) => t.id !== targetTabId)?.id || targetTabId
              : activeTabId;
          const panes = [
            { id: 'pane-1', tabId: p1Id },
            { id: 'pane-2', tabId: targetTabId },
          ];
          return {
            enabled: true,
            panes,
            activePaneId: 'pane-2',
            layout: '2-vertical',
            dividerPositions: SplitViewService.getDefaultDividers('2-vertical'),
            leftTabId: p1Id,
            rightTabId: targetTabId,
            activePane: 'right',
            dividerPosition: 50,
          };
        }

        const existingPaneIndex = prev.panes.findIndex((p) => p.tabId === targetTabId);
        if (existingPaneIndex !== -1) {
          return { ...prev, activePaneId: prev.panes[existingPaneIndex].id };
        }

        if (prev.panes.length < 4) {
          const newPaneId = `pane-${prev.panes.length + 1}`;
          const newPanes = [...prev.panes, { id: newPaneId, tabId: targetTabId }];
          const layout = SplitViewService.getDefaultLayoutForCount(newPanes.length);
          return {
            ...prev,
            panes: newPanes,
            activePaneId: newPaneId,
            layout,
            dividerPositions: SplitViewService.getDefaultDividers(layout),
          };
        }

        const updatedPanes = prev.panes.map((p) =>
          p.id === prev.activePaneId ? { ...p, tabId: targetTabId } : p
        );
        return {
          ...prev,
          panes: updatedPanes,
        };
      });
      setActiveTabId(targetTabId);
    },
    [activeTabId, tabs]
  );

  const handleSelectPane = useCallback((paneId: string) => {
    setSplitViewState((prev) => {
      const found = prev.panes.find((p) => p.id === paneId);
      if (found) {
        setActiveTabId(found.tabId);
      }
      return {
        ...prev,
        activePaneId: paneId,
        activePane: paneId === prev.panes[1]?.id ? 'right' : 'left',
      };
    });
  }, []);

  const handleClosePane = useCallback((paneId: string) => {
    setSplitViewState((prev) => {
      const remainingPanes = prev.panes.filter((p) => p.id !== paneId);
      if (remainingPanes.length < 2) {
        const remainingTabId = remainingPanes[0]?.tabId || prev.panes[0]?.tabId;
        if (remainingTabId) {
          setActiveTabId(remainingTabId);
        }
        return {
          ...prev,
          enabled: false,
          panes: remainingPanes,
        };
      }

      const layout = SplitViewService.getAvailableLayouts(remainingPanes.length).includes(prev.layout)
        ? prev.layout
        : SplitViewService.getDefaultLayoutForCount(remainingPanes.length);

      const activePaneId = remainingPanes.some((p) => p.id === prev.activePaneId)
        ? prev.activePaneId
        : remainingPanes[0].id;

      const activePane = remainingPanes.find((p) => p.id === activePaneId);
      if (activePane) {
        setActiveTabId(activePane.tabId);
      }

      return {
        ...prev,
        panes: remainingPanes,
        activePaneId,
        layout,
        dividerPositions: SplitViewService.getDefaultDividers(layout),
      };
    });
  }, []);

  const handleSelectLayout = useCallback((layout: SplitLayoutType) => {
    setSplitViewState((prev) => ({
      ...prev,
      layout,
      dividerPositions: SplitViewService.getDefaultDividers(layout),
    }));
  }, []);

  const handleAddPane = useCallback(() => {
    setSplitViewState((prev) => {
      if (prev.panes.length >= 4) return prev;

      const usedTabIds = new Set(prev.panes.map((p) => p.tabId));
      let targetTabId = tabs.find((t) => !usedTabIds.has(t.id))?.id;

      if (!targetTabId) {
        targetTabId = `tab-${Date.now()}`;
        const newTab: BrowserTab = {
          id: targetTabId,
          title: 'New Tab',
          url: 'freedom://newtab',
          displayUrl: 'freedom://newtab',
          isLoading: false,
          canGoBack: false,
          canGoForward: false,
          isSuspended: false,
          lastActive: Date.now(),
          isCrashed: false,
          history: ['freedom://newtab'],
          historyIndex: 0,
          zoomLevel: ZoomService.getZoomForUrl('freedom://newtab'),
          security: 'internal',
        };
        setTabs((tList) => [...tList, newTab]);
      }

      const newPaneId = `pane-${prev.panes.length + 1}`;
      const newPanes = [...prev.panes, { id: newPaneId, tabId: targetTabId }];
      const layout = SplitViewService.getDefaultLayoutForCount(newPanes.length);

      setActiveTabId(targetTabId);

      return {
        ...prev,
        panes: newPanes,
        activePaneId: newPaneId,
        layout,
        dividerPositions: SplitViewService.getDefaultDividers(layout),
      };
    });
  }, [tabs]);

  const handleResetDividers = useCallback(() => {
    setSplitViewState((prev) => ({
      ...prev,
      dividerPositions: SplitViewService.getDefaultDividers(prev.layout),
    }));
  }, []);

  const handleSwitchPaneTab = useCallback((paneId: string, targetTabId: string) => {
    setSplitViewState((prev) => {
      const otherPane = prev.panes.find((p) => p.tabId === targetTabId && p.id !== paneId);
      const currentPane = prev.panes.find((p) => p.id === paneId);
      const currentTabId = currentPane?.tabId;

      const updatedPanes = prev.panes.map((p) => {
        if (p.id === paneId) {
          return { ...p, tabId: targetTabId };
        }
        if (otherPane && currentTabId && p.id === otherPane.id) {
          return { ...p, tabId: currentTabId };
        }
        return p;
      });

      return {
        ...prev,
        panes: updatedPanes,
        activePaneId: paneId,
      };
    });
    setActiveTabId(targetTabId);
  }, []);

  const handleNewTabInPane = useCallback((paneId: string) => {
    const newTabId = `tab-${Date.now()}`;
    const newTab: BrowserTab = {
      id: newTabId,
      title: 'New Tab',
      url: 'freedom://newtab',
      displayUrl: 'freedom://newtab',
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      isSuspended: false,
      lastActive: Date.now(),
      isCrashed: false,
      history: ['freedom://newtab'],
      historyIndex: 0,
      zoomLevel: ZoomService.getZoomForUrl('freedom://newtab'),
      security: 'internal',
    };
    setTabs((tList) => [...tList, newTab]);

    setSplitViewState((prev) => {
      const updatedPanes = prev.panes.map((p) =>
        p.id === paneId ? { ...p, tabId: newTabId } : p
      );
      return {
        ...prev,
        panes: updatedPanes,
        activePaneId: paneId,
      };
    });
    setActiveTabId(newTabId);
  }, []);

  const handleDividerChange = useCallback((positions: number[]) => {
    setSplitViewState((prev) => ({ ...prev, dividerPositions: positions }));
  }, []);

  const handlePaneNavigate = useCallback(
    (tabId: string, url: string) => {
      handleNavigate(url, tabId);
    },
    [handleNavigate]
  );

  const paneBackNow = useCallback(
    (tabId: string) => {
      const target = tabs.find((t) => t.id === tabId);
      if (!target) return;
      if (!target.url.startsWith('freedom://')) {
        nativeBridge.goBackNative(tabId);
      }
    },
    [tabs]
  );
  const paneBackRef = useRef(paneBackNow);
  paneBackRef.current = paneBackNow;
  const handlePaneBack = useCallback((tabId: string) => {
    void guardLeave([tabId], 'leave', () => paneBackRef.current(tabId));
  }, [guardLeave]);

  const paneForwardNow = useCallback(
    (tabId: string) => {
      const target = tabs.find((t) => t.id === tabId);
      if (!target) return;
      if (!target.url.startsWith('freedom://')) {
        nativeBridge.goForwardNative(tabId);
      }
    },
    [tabs]
  );
  const paneForwardRef = useRef(paneForwardNow);
  paneForwardRef.current = paneForwardNow;
  const handlePaneForward = useCallback((tabId: string) => {
    void guardLeave([tabId], 'leave', () => paneForwardRef.current(tabId));
  }, [guardLeave]);

  const paneReloadNow = useCallback(
    (tabId: string) => {
      const target = tabs.find((t) => t.id === tabId);
      if (!target) return;
      if (!target.url.startsWith('freedom://')) {
        nativeBridge.reloadNative(tabId);
      }
      setTabs((prev) =>
        prev.map((t) => (t.id === tabId ? { ...t, isLoading: true } : t))
      );
      setTimeout(() => {
        setTabs((prev) =>
          prev.map((t) => (t.id === tabId ? { ...t, isLoading: false } : t))
        );
      }, 600);
    },
    [tabs]
  );
  const paneReloadRef = useRef(paneReloadNow);
  paneReloadRef.current = paneReloadNow;
  const handlePaneReload = useCallback((tabId: string) => {
    void guardLeave([tabId], 'leave', () => paneReloadRef.current(tabId));
  }, [guardLeave]);

  // Webview lifecycle synchronization
  const handleTabNavigationChange = useCallback(
    (
      tabId: string,
      data: {
        url: string;
        title?: string;
        favicon?: string;
        canGoBack: boolean;
        canGoForward: boolean;
        insecure?: boolean;
      }
    ) => {
      setTabs((prev) =>
        prev.map((t) => {
          if (t.id === tabId) {
            const url = data.url;
            const isInternal = url.startsWith('freedom://');
            const isNewTab = url === 'freedom://newtab';
            const title = isNewTab
              ? 'New Tab'
              : data.title || t.title || (isInternal ? 'Freedom Tab' : SearchEngineService.extractDomain(url));
            const favicon = isInternal
              ? undefined
              : (data.favicon || t.favicon || FaviconService.getFaviconSync(url));

            // Record history for external pages
            if (!isInternal && url) {
              HistoryService.addEntry(title, url, favicon, Boolean(t.isPrivate));
            }

            return {
              ...t,
              url,
              displayUrl: url,
              title,
              favicon,
              // Also allow Back when the site was opened from an internal page (New Tab)
              canGoBack:
                data.canGoBack ||
                (!isInternal && (t.history[t.historyIndex - 1] || '').startsWith('freedom://')),
              canGoForward: data.canGoForward,
              security: isInternal ? 'internal' : SearchEngineService.addressOf(url).startsWith('https://') && !data.insecure ? 'secure' : 'insecure',
              lastActive: Date.now(),
            };
          }
          return t;
        })
      );
    },
    []
  );

  const handleTabTitleChange = useCallback((tabId: string, title: string) => {
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id === tabId) {
          const finalTitle = t.url === 'freedom://newtab' ? 'New Tab' : t.url.startsWith('freedom://') ? 'Freedom Tab' : title;
          if (!t.url.startsWith('freedom://')) {
            HistoryService.updateEntryTitleAndFavicon(t.url, finalTitle, undefined);
          }
          return { ...t, title: finalTitle };
        }
        return t;
      })
    );
  }, []);

  const handleTabFaviconChange = useCallback((tabId: string, favicon: string) => {
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id === tabId) {
          if (t.url.startsWith('freedom://')) {
            return { ...t, favicon: undefined };
          }
          HistoryService.updateEntryTitleAndFavicon(t.url, undefined, favicon);
          return { ...t, favicon };
        }
        return t;
      })
    );
  }, []);

  const handleTabLoadingChange = useCallback((tabId: string, isLoading: boolean) => {
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id === tabId) {
          if (!isLoading && t.url && !t.url.startsWith('freedom://')) {
            HistoryService.addEntry(t.title, t.url, t.favicon, Boolean(t.isPrivate));
          }
          return { ...t, isLoading };
        }
        return t;
      })
    );
  }, []);

  const handleTabZoomChange = useCallback((tabId: string, zoomLevel: number) => {
    setTabs((prev) =>
      prev.map((t) => (t.id === tabId ? { ...t, zoomLevel } : t))
    );
  }, []);

  // Per-site Zoom synchronization when active tab changes
  useEffect(() => {
    if (activeTab) {
      const storedZoom = ZoomService.getZoomForUrl(activeTab.url);
      if (storedZoom !== activeTab.zoomLevel) {
        setTabs((prev) =>
          prev.map((t) => (t.id === activeTab.id ? { ...t, zoomLevel: storedZoom } : t))
        );
      }
      if (!activeTab.url.startsWith('freedom://')) {
        nativeBridge.setWebviewZoom(activeTab.id, (storedZoom || 100) / 100);
      }
    }
  }, [activeTab?.id, activeTab?.url]);

  // Electron IPC events (downloads, new-window, context menu open-tab, search-text)
  useEffect(() => {
    if (typeof window !== 'undefined' && (window as any).electronAPI?.on) {
      const unsubNewWindow = (window as any).electronAPI.on('webview-new-window', ({ url }: { url: string }) => {
        handleNewTab(url);
      });
      const unsubOpenTab = (window as any).electronAPI.on(
        'webview-open-tab',
        ({ url, active, isPrivate }: { url: string; active?: boolean; isPrivate?: boolean }) => {
          handleNewTab(url, { background: active === false, isPrivate });
        }
      );
      const unsubSearchText = (window as any).electronAPI.on('webview-search-text', ({ text, isPrivate }: { text: string; isPrivate?: boolean }) => {
        const targetUrl = SearchEngineService.searchUrl(text, settings.defaultSearchEngine);
        handleNewTab(targetUrl, { isPrivate });
      });
      const unsubDlStart = (window as any).electronAPI.on('download-start', (item: DownloadItem) => {
        setDownloads((prev) => [item, ...prev.filter((d) => d.id !== item.id)]);
        setIsDownloadsOpen(true);
      });
      const unsubDlProgress = (window as any).electronAPI.on('download-progress', (item: DownloadItem) => {
        setDownloads((prev) => {
          const idx = prev.findIndex((d) => d.id === item.id);
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = { ...next[idx], ...item };
            return next;
          }
          return [item, ...prev];
        });
      });
      const unsubDlDone = (window as any).electronAPI.on('download-completed', (item: DownloadItem) => {
        setDownloads((prev) => {
          const idx = prev.findIndex((d) => d.id === item.id);
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = { ...next[idx], ...item };
            return next;
          }
          return [item, ...prev];
        });
      });

      // Guest webview keyboard events forwarding
      const unsubZoomIn = (window as any).electronAPI.on('webview-zoom-in', () => {
        handleZoomIn();
      });
      const unsubZoomOut = (window as any).electronAPI.on('webview-zoom-out', () => {
        handleZoomOut();
      });
      const unsubZoomReset = (window as any).electronAPI.on('webview-zoom-reset', () => {
        handleResetZoom();
      });
      const unsubExternalUrl = (window as any).electronAPI.on('open-external-url', ({ url: incomingUrl }: { url: string }) => {
        if (!incomingUrl) return;
        setTabs((prev) => {
          if (prev.length === 1 && prev[0].url === 'freedom://newtab') {
            return [
              {
                ...prev[0],
                url: incomingUrl,
                displayUrl: SearchEngineService.formatDisplayUrl(incomingUrl),
                title: SearchEngineService.extractDomain(incomingUrl),
                isLoading: false,
                history: [incomingUrl],
                historyIndex: 0,
                zoomLevel: ZoomService.getZoomForUrl(incomingUrl),
                security: incomingUrl.startsWith('https://') || incomingUrl.startsWith('file://') ? 'secure' : 'insecure',
              },
            ];
          }
          const newId = `tab-${Date.now()}`;
          const newTab: BrowserTab = {
            id: newId,
            title: SearchEngineService.extractDomain(incomingUrl),
            url: incomingUrl,
            displayUrl: SearchEngineService.formatDisplayUrl(incomingUrl),
            isLoading: false,
            canGoBack: false,
            canGoForward: false,
            isSuspended: false,
            lastActive: Date.now(),
            isCrashed: false,
            history: [incomingUrl],
            historyIndex: 0,
            zoomLevel: ZoomService.getZoomForUrl(incomingUrl),
            security: incomingUrl.startsWith('https://') || incomingUrl.startsWith('file://') ? 'secure' : 'insecure',
          };
          setActiveTabId(newId);
          return [...prev, newTab];
        });
      });

      const unsubPageAction = (window as any).electronAPI.on('webview-page-action', ({ webContentsId, action }: { webContentsId: number; action: 'print' | 'save-pdf' | 'reader' }) => {
        const tab = tabOfContents(webContentsId);
        if (tab) void (action === 'reader' ? handleToggleReader(tab.id) : handlePageAction(action, tab.id));
      });
      const unsubShortcut = (window as any).electronAPI.on('webview-shortcut', (action: string) => {
        switch (action) {
          case 'new-tab':
            handleNewTab();
            break;
          case 'new-private-tab':
            handleNewTab('freedom://newtab', { isPrivate: true });
            break;
          case 'open-file':
            handleOpenFile();
            break;
          case 'close-tab':
            if (activeTabId) handleCloseTab(activeTabId);
            break;
          case 'restore-tab':
            handleRestoreClosedTab();
            break;
          case 'focus-url': {
            const omnibar = document.getElementById('browser-omnibar-input');
            omnibar?.focus();
            (omnibar as HTMLInputElement)?.select?.();
            break;
          }
          case 'find-in-page':
            setFindState((prev) => ({ ...prev, isOpen: !prev.isOpen }));
            break;
          case 'print':
            if (activePageIdRef.current) void handlePageAction('print', activePageIdRef.current);
            break;
          case 'reader':
            void handleToggleReader();
            break;
          case 'search-tabs':
            setIsTabSearchOpen((prev) => !prev);
            break;
          case 'open-history':
            setIsHistoryOpen((prev) => !prev);
            break;
          case 'toggle-bookmark':
            handleToggleBookmark();
            break;
          case 'open-downloads':
            setIsDownloadsOpen((prev) => !prev);
            break;
          case 'reload':
            handleReload();
            break;
          case 'hard-reload':
            handleHardReload();
            break;
        }
      });

      return () => {
        unsubExternalUrl?.();
        unsubNewWindow?.();
        unsubOpenTab?.();
        unsubSearchText?.();
        unsubDlStart?.();
        unsubDlProgress?.();
        unsubDlDone?.();
        unsubZoomIn?.();
        unsubZoomOut?.();
        unsubZoomReset?.();
        unsubPageAction?.();
        unsubShortcut?.();
      };
    }
  }, [
    handleNewTab,
    handleOpenFile,
    handleCloseTab,
    handleRestoreClosedTab,
    handleToggleBookmark,
    handleReload,
    handleZoomIn,
    handleZoomOut,
    handleResetZoom,
    settings.defaultSearchEngine,
    activeTabId,
    activeTab,
  ]);

  // Ctrl + mouse wheel over browser UI / internal pages (New Tab, FRC); web pages report it from main
  useEffect(() => {
    let last = 0;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.deltaY === 0) return;
      e.preventDefault();
      const now = Date.now();
      if (now - last < 60) return; // touchpads emit bursts of tiny deltas
      last = now;
      if (e.deltaY < 0) handleZoomIn();
      else handleZoomOut();
    };
    const onPageWheel = (e: Event) => ((e as CustomEvent).detail === 'in' ? handleZoomIn() : handleZoomOut());
    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('freedom-ctrl-wheel', onPageWheel);
    return () => {
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('freedom-ctrl-wheel', onPageWheel);
    };
  }, [handleZoomIn, handleZoomOut]);

  // Full suite of Standard Browser Shortcuts (Requirement 8)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isCtrlOrCmd = e.ctrlKey || e.metaKey;

      // Ctrl+L: Focus address bar
      if (isCtrlOrCmd && !e.shiftKey && keyIs(e, 'l')) {
        e.preventDefault();
        const omnibar = document.getElementById('browser-omnibar-input');
        omnibar?.focus();
        (omnibar as HTMLInputElement)?.select?.();
        return;
      }

      // Ctrl+T: New tab
      if (isCtrlOrCmd && !e.shiftKey && keyIs(e, 't')) {
        e.preventDefault();
        handleNewTab();
        return;
      }

      // Ctrl+Shift+N: New incognito tab
      if (isCtrlOrCmd && e.shiftKey && keyIs(e, 'n')) {
        e.preventDefault();
        handleNewTab('freedom://newtab', { isPrivate: true });
        return;
      }

      // Ctrl+Shift+T: Restore recently closed tab
      if (isCtrlOrCmd && e.shiftKey && keyIs(e, 't')) {
        e.preventDefault();
        handleRestoreClosedTab();
        return;
      }

      // Ctrl+Shift+A: Search tabs
      if (isCtrlOrCmd && e.shiftKey && keyIs(e, 'a')) {
        e.preventDefault();
        setIsTabSearchOpen((prev) => !prev);
        return;
      }

      // F9: Reader view
      if (e.key === 'F9' && !isCtrlOrCmd && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        void handleToggleReader();
        return;
      }

      // Ctrl+W: Close current tab
      if (isCtrlOrCmd && !e.shiftKey && keyIs(e, 'w')) {
        e.preventDefault();
        if (activeTabId) handleCloseTab(activeTabId);
        return;
      }

      // Ctrl+Tab: Next tab
      if (isCtrlOrCmd && !e.shiftKey && e.key === 'Tab') {
        e.preventDefault();
        const currentIndex = tabs.findIndex((t) => t.id === activeTabId);
        const nextIndex = (currentIndex + 1) % tabs.length;
        setActiveTabId(tabs[nextIndex].id);
        return;
      }

      // Ctrl+Shift+Tab: Previous tab
      if (isCtrlOrCmd && e.shiftKey && e.key === 'Tab') {
        e.preventDefault();
        const currentIndex = tabs.findIndex((t) => t.id === activeTabId);
        const prevIndex = (currentIndex - 1 + tabs.length) % tabs.length;
        setActiveTabId(tabs[prevIndex].id);
        return;
      }

      // Ctrl+P: Print
      if (isCtrlOrCmd && !e.shiftKey && keyIs(e, 'p')) {
        e.preventDefault();
        if (activePageIdRef.current) void handlePageAction('print', activePageIdRef.current);
        return;
      }

      // Ctrl+F: Find in page
      if (isCtrlOrCmd && !e.shiftKey && keyIs(e, 'f')) {
        e.preventDefault();
        setFindState((prev) => ({ ...prev, isOpen: !prev.isOpen }));
        return;
      }

      // Ctrl+D: Toggle Bookmark
      if (isCtrlOrCmd && !e.shiftKey && keyIs(e, 'd')) {
        e.preventDefault();
        handleToggleBookmark();
        return;
      }

      // Ctrl+H: History
      if (isCtrlOrCmd && !e.shiftKey && keyIs(e, 'h')) {
        e.preventDefault();
        setIsHistoryOpen((prev) => !prev);
        return;
      }

      // Ctrl+J: Downloads
      if (isCtrlOrCmd && !e.shiftKey && keyIs(e, 'j')) {
        e.preventDefault();
        setIsDownloadsOpen((prev) => !prev);
        return;
      }

      // Ctrl+R: Reload active tab
      if (isCtrlOrCmd && !e.shiftKey && keyIs(e, 'r')) {
        e.preventDefault();
        handleReload();
        return;
      }

      // Ctrl+Shift+R: Hard reload
      if (isCtrlOrCmd && e.shiftKey && keyIs(e, 'r')) {
        e.preventDefault();
        handleHardReload();
        return;
      }

      // Ctrl+0 or Numpad0: Reset zoom
      if (isCtrlOrCmd && (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0')) {
        e.preventDefault();
        handleResetZoom();
        return;
      }

      // Ctrl++ or Ctrl+=: Zoom in
      if (
        isCtrlOrCmd &&
        (e.key === '=' ||
          e.key === '+' ||
          e.key === 'Add' ||
          e.code === 'Equal' ||
          e.code === 'NumpadAdd')
      ) {
        e.preventDefault();
        handleZoomIn();
        return;
      }

      // Ctrl+- or Ctrl+_: Zoom out
      if (
        isCtrlOrCmd &&
        (e.key === '-' ||
          e.key === '_' ||
          e.key === 'Subtract' ||
          e.code === 'Minus' ||
          e.code === 'NumpadSubtract')
      ) {
        e.preventDefault();
        handleZoomOut();
        return;
      }

      // Shift+Esc: Task Manager
      if (e.shiftKey && e.key === 'Escape') {
        e.preventDefault();
        setIsTaskManagerOpen((prev) => !prev);
        return;
      }

      // F12 or Ctrl+Shift+I: DevTools
      if (e.key === 'F12' || (isCtrlOrCmd && e.shiftKey && keyIs(e, 'i'))) {
        e.preventDefault();
        setIsDevToolsOpen((prev) => !prev);
        return;
      }

      // Ctrl+,: Settings
      if (isCtrlOrCmd && e.key === ',') {
        e.preventDefault();
        setIsSettingsOpen(true);
        return;
      }

      // Ctrl+O: Open File
      if (isCtrlOrCmd && keyIs(e, 'o')) {
        e.preventDefault();
        handleOpenFile();
        return;
      }

      // F11: Fullscreen toggle
      if (e.key === 'F11') {
        e.preventDefault();
        nativeBridge.toggleFullScreen().then((fs) => setIsFullScreen(fs));
        return;
      }

      // Escape: Close close-confirm modal, exit fullscreen, or close transient UI
      if (e.key === 'Escape') {
        if (showCloseConfirmModal) {
          setShowCloseConfirmModal(false);
          return;
        }
        if (isFullScreen) {
          nativeBridge.setFullScreen(false).then(() => setIsFullScreen(false));
          return;
        }
        // Panels and menus close through the panel manager (src/hooks/usePanel.tsx)
        if (findState.isOpen && !activePanel) handleCloseFind();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    tabs,
    activeTabId,
    activeTab,
    isFullScreen,
    showCloseConfirmModal,
    findState.isOpen,
    activePanel,
    handleNewTab,
    handleOpenFile,
    handleRestoreClosedTab,
    handleCloseTab,
    handleToggleBookmark,
    handleReload,
    handleZoomIn,
    handleZoomOut,
    handleResetZoom,
    handleCloseFind,
  ]);

  // Global Drag & Drop: Drag any local HTML or file into the window to open in a new tab
  useEffect(() => {
    let dragCounter = 0;

    const handleDragEnter = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) {
        dragCounter++;
        setIsDraggingFile(true);
      }
    };

    const handleDragOver = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
    };

    const handleDragLeave = (e: DragEvent) => {
      e.preventDefault();
      dragCounter--;
      if (dragCounter <= 0) {
        dragCounter = 0;
        setIsDraggingFile(false);
      }
    };

    const handleDrop = (e: DragEvent) => {
      e.preventDefault();
      dragCounter = 0;
      setIsDraggingFile(false);

      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        const file = e.dataTransfer.files[0];
        let filePath = '';
        if ((window as any).electronAPI?.getPathForFile) {
          try {
            filePath = (window as any).electronAPI.getPathForFile(file);
          } catch {}
        }
        if (!filePath) {
          filePath = (file as any).path || '';
        }

        if (filePath) {
          const isWindows = /^[a-zA-Z]:[/\\]/.test(filePath);
          let fileUrl: string;
          if (filePath.startsWith('file://')) {
            fileUrl = filePath;
          } else if (isWindows) {
            fileUrl = 'file:///' + encodeURI(filePath.replace(/\\/g, '/'));
          } else {
            fileUrl = 'file://' + encodeURI(filePath);
          }
          handleNewTab(fileUrl);
        }
      }
    };

    window.addEventListener('dragenter', handleDragEnter);
    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('dragleave', handleDragLeave);
    window.addEventListener('drop', handleDrop);
    return () => {
      window.removeEventListener('dragenter', handleDragEnter);
      window.removeEventListener('dragover', handleDragOver);
      window.removeEventListener('dragleave', handleDragLeave);
      window.removeEventListener('drop', handleDrop);
    };
  }, [handleNewTab]);

  const isPerformanceMode = settings.browserMode === 'performance';

  // Maps the active theme palette onto the design tokens declared in index.css.
  // Surfaces are flattened onto the page background (some presets use translucent rgba
  // values, which made popovers see-through), and secondary text is derived from the
  // primary text so every preset keeps the same neutral hierarchy as the reference.
  const paletteToTokens = (p?: typeof settings.palette): Record<string, string> => {
    if (!p) return {};
    const parse = (c: string): [number, number, number, number] | null => {
      const v = c.trim();
      const hex = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
      if (hex) {
        const h = hex[1].length === 3 ? hex[1].replace(/./g, (x) => x + x) : hex[1];
        return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
      }
      const rgb = v.match(/^rgba?\(([^)]+)\)$/i);
      if (rgb) {
        const [r, g, b, a = '1'] = rgb[1].split(',').map((x) => x.trim());
        return [Number(r), Number(g), Number(b), Number(a)];
      }
      return null;
    };
    const base = parse(p.mainBg) || [12, 14, 16, 1];
    const solid = (c: string) => {
      const v = parse(c);
      if (!v) return c;
      const mix = (i: number) => Math.round(v[i] * v[3] + base[i] * (1 - v[3]));
      return `rgb(${mix(0)}, ${mix(1)}, ${mix(2)})`;
    };
    return {
      '--fb-accent': p.accentColor,
      '--fb-focus': p.focusColor,
      '--fb-bg': p.mainBg,
      '--fb-chrome': solid(p.headerBg),
      '--fb-sidebar': solid(p.sidebarBg),
      '--fb-surface': solid(p.cardBg),
      '--fb-surface-hover': solid(p.cardHoverBg),
      '--fb-surface-3': `color-mix(in srgb, ${p.textColor} 8%, ${solid(p.cardHoverBg)})`,
      '--fb-input': solid(p.inputBg),
      '--fb-text': p.textColor,
      '--fb-text-2': `color-mix(in srgb, ${p.textColor} 68%, ${p.mainBg})`,
      '--fb-text-3': `color-mix(in srgb, ${p.textColor} 50%, ${p.mainBg})`,
      '--fb-border': p.borderColor,
      '--fb-scrollbar': p.scrollbarColor,
    };
  };

  // Keep the main process privacy filters (DNT/GPC, 3rd-party cookies, popups, ad blocker) in sync with Settings
  useEffect(() => {
    window.electronAPI?.setPrivacySettings?.({
      doNotTrack: settings.doNotTrack,
      blockThirdPartyCookies: settings.blockThirdPartyCookies,
      popupsBlocked: settings.popupsBlocked,
      adBlockEnabled: settings.adBlockEnabled,
      checkForUpdates: settings.checkForUpdates,
      httpsOnly: settings.httpsOnly,
      spellcheck: settings.spellcheck,
      secureDns: settings.secureDns,
      secureDnsCustomUrl: settings.secureDnsCustomUrl,
      clearBrowsingDataOnExit: settings.clearBrowsingDataOnExit,
      askWhereToSaveDownloads: settings.askWhereToSaveDownloads,
      backgroundTabThrottling: settings.backgroundTabThrottling,
      smoothScrolling: settings.smoothScrolling,
      fingerprintProtection: settings.fingerprintProtection,
    });
  }, [
    settings.doNotTrack, settings.blockThirdPartyCookies, settings.popupsBlocked, settings.adBlockEnabled, settings.checkForUpdates,
    settings.httpsOnly, settings.spellcheck, settings.secureDns, settings.secureDnsCustomUrl,
    settings.clearBrowsingDataOnExit, settings.askWhereToSaveDownloads, settings.backgroundTabThrottling, settings.smoothScrolling, settings.fingerprintProtection,
  ]);

  // Local diagnostic log (Settings → Diagnostics): on from the start when it was left on
  useEffect(() => {
    logger.setLoggingEnabled(settings.localDiagnosticLogs);
  }, [settings.localDiagnosticLogs]);

  // Download speed cap is enforced by the main-process download governor
  useEffect(() => {
    window.electronAPI?.setDownloadSpeedLimit?.(settings.downloadSpeedLimitKBps ?? 0);
  }, [settings.downloadSpeedLimitKBps]);

  // Portals (menus, popovers) render into <body>, so tokens also live on <html>
  useEffect(() => {
    const root = document.documentElement;
    Object.entries(paletteToTokens(settings.palette)).forEach(([k, v]) => v && root.style.setProperty(k, v));
  }, [settings.palette]);

  // Color theme classes & palette resolution
  const getBackgroundColor = () => {
    if (settings.applyThemeToBackground && settings.palette?.mainBg) {
      return settings.palette.mainBg;
    }
    if (!settings.applyThemeToBackground) {
      return '#06080b';
    }
    switch (settings.backgroundColor) {
      case 'dark-green':
        return '#042017';
      case 'dark-blue':
        return '#091326';
      case 'custom':
        return settings.customBackgroundColor;
      case 'black':
      default:
        return '#06080b';
    }
  };

  const getHeaderColorClass = () => {
    if (settings.palette?.headerBg) {
      return 'bg-[var(--theme-header)]';
    }
    switch (settings.headerColor) {
      case 'dark-green':
        return 'bg-[#052e16]';
      case 'dark-blue':
        return 'bg-[#0c1a30]';
      case 'crimson':
        return 'bg-[#3f1212]';
      case 'light':
        return 'bg-[#1e293b]';
      case 'black':
      default:
        return 'bg-[#090b10]';
    }
  };

  // ---- Dockable panels (drag the grip of the sidebar / toolbar to another window edge) ----
  const sidebarDock = settings.sidebarDock ?? 'left';
  const toolbarDock = settings.toolbarDock ?? 'top';
  const [dockDrag, setDockDrag] = useState<{ target: 'sidebar' | 'toolbar'; edge: DockEdge } | null>(null);
  const startDockDrag = (target: 'sidebar' | 'toolbar', e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    let moved = false;
    const onMove = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
      moved = true;
      setDockDrag({ target, edge: nearestEdge(ev.clientX, ev.clientY) });
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setDockDrag(null);
      if (!moved) return;
      const edge = nearestEdge(ev.clientX, ev.clientY);
      setSettings((prev) => ({ ...prev, [target === 'sidebar' ? 'sidebarDock' : 'toolbarDock']: edge }));
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const omniboxData = {
    tabs,
    engines: settings.searchEngines,
    engineId: settings.defaultSearchEngine,
    searchSuggestions: settings.searchSuggestions,
    onSwitchTab: handleSelectTab,
  };

  const navigationBar = (
    <Navigation
      dock={toolbarDock}
      onDockDragStart={isEditingLayout ? (e) => startDockDrag('toolbar', e) : undefined}
      onEditLayout={() => setIsEditingLayout(true)}
      currentTab={activeTab}
      onNavigate={handleNavigate}
      onBack={handleBack}
      onForward={handleForward}
      onReload={handleReload}
      onStop={() => {
        if (activeTab) {
          nativeBridge.stopLoading(activeTab.id);
          setTabs((prev) =>
            prev.map((t) => (t.id === activeTab.id ? { ...t, isLoading: false } : t))
          );
        }
      }}
      onHome={() => handleNavigate(homepageUrl(settings))}
      onNewPrivateTab={() => handleNewTab('freedom://newtab', { isPrivate: true })}
      onManageExtensions={() => {
        setSettingsInitialTab('extensions');
        setIsSettingsOpen(true);
      }}
      onOpenSettings={() => setIsSettingsOpen(true)}
      onOpenTaskManager={() => setIsTaskManagerOpen(true)}
      onOpenDownloads={() => setIsDownloadsOpen((v) => !v)}
      onToggleDevTools={() => setIsDevToolsOpen(!isDevToolsOpen)}
      onOpenAbout={() => setIsAboutOpen(true)}
      defaultSearchEngine={settings.defaultSearchEngine}
      downloadsCount={downloads.filter((d) => d.state === 'progressing').length}
      headerColorClass={getHeaderColorClass()}
      isDevToolsOpen={isDevToolsOpen}
      isBookmarked={isCurrentBookmarked}
      onToggleBookmark={handleToggleBookmark}
      onOpenBookmarks={() => setIsBookmarksOpen((v) => !v)}
      onOpenHistory={() => setIsHistoryOpen((v) => !v)}
      onPrint={() => activeTab && handlePageAction('print', activeTab.id)}
      onSavePdf={() => activeTab && handlePageAction('save-pdf', activeTab.id)}
      readerState={readerState}
      onToggleReader={() => void handleToggleReader()}
      readerPrefs={settings.readerView}
      onReaderPrefs={(readerView) => setSettings((prev) => ({ ...prev, readerView }))}
      onSearchTabs={() => setIsTabSearchOpen(true)}
      onToggleFind={() => setFindState((prev) => ({ ...prev, isOpen: !prev.isOpen }))}
      onOpenBlockedPopup={(url) => handleNewTab(url, { isPrivate: activeTab?.isPrivate })}
      zoomLevel={activeTab?.zoomLevel || 100}
      onZoomIn={handleZoomIn}
      onZoomOut={handleZoomOut}
      onResetZoom={handleResetZoom}
      onSortTabs={handleSortTabs}
      isSplitView={splitViewState.enabled}
      onToggleSplitView={handleToggleSplitView}
      onToggleFRCPopover={() => setIsFRCPopoverOpen((prev) => !prev)}
      isFRCPopoverOpen={isFRCPopoverOpen}
      browserRamMb={frcStats ? (frcStats.totalBrowserRamMb ?? frcStats.browserRamMb ?? Math.round(frcStats.totalBrowserRamBytes / (1024 * 1024))) : 0}
      systemRamMb={frcStats ? (frcStats.totalSystemRamMb ?? Math.round(frcStats.totalSystemRamBytes / (1024 * 1024))) : 0}
      memoryPressureLevel={frcStats?.memoryPressureLevel || 'normal'}
      privacyToggles={[
        { key: 'adBlockEnabled', label: translate(normalizeLanguage(settings.language), 'menu.adBlock'), value: settings.adBlockEnabled, icon: ShieldBan },
        { key: 'popupsBlocked', label: translate(normalizeLanguage(settings.language), 'menu.blockPopups'), value: settings.popupsBlocked, icon: AppWindow },
        { key: 'blockThirdPartyCookies', label: translate(normalizeLanguage(settings.language), 'menu.trackerProtection'), value: settings.blockThirdPartyCookies, icon: ShieldCheck },
        { key: 'doNotTrack', label: translate(normalizeLanguage(settings.language), 'menu.doNotTrack'), value: settings.doNotTrack, icon: EyeOff },
      ]}
      onTogglePrivacy={(key) =>
        setSettings((prev) => ({ ...prev, [key]: !prev[key as 'doNotTrack' | 'blockThirdPartyCookies' | 'popupsBlocked' | 'adBlockEnabled'] }))
      }
    />
  );

  const sidebarRail = (
    <Sidebar
      dock={sidebarDock}
      onDockDragStart={isEditingLayout ? (e) => startDockDrag('sidebar', e) : undefined}
      active={
        isTabsOverviewOpen
          ? 'tabs'
          : isBookmarksOpen
          ? 'bookmarks'
          : isHistoryOpen
          ? 'history'
          : isDownloadsOpen
          ? 'downloads'
          : activeTab?.url === 'freedom://newtab'
          ? 'home'
          : (null as SidebarSection)
      }
      collapsed={isSidebarCollapsed}
      tabsCount={tabs.length}
      activeDownloads={downloads.filter((d) => d.state === 'progressing').length}
      onHome={() => {
        setIsTabsOverviewOpen(false);
        handleNavigate(homepageUrl(settings));
      }}
      onTabs={() => setIsTabsOverviewOpen((v) => !v)}
      onBookmarks={() => setIsBookmarksOpen((v) => !v)}
      onHistory={() => setIsHistoryOpen((v) => !v)}
      onDownloads={() => setIsDownloadsOpen((v) => !v)}
      onSettings={() => setIsSettingsOpen(true)}
      onToggleCollapsed={() => setIsSidebarCollapsed((v) => !v)}
    />
  );

  return (
    <I18nProvider
      currentLanguage={settings.language}
      onLanguageChange={(newLang) =>
        setSettings((prev) => ({ ...prev, language: newLang }))
      }
    >
      <PanelProvider value={panels}>
    <OmniboxProvider value={omniboxData}>
      <div
        id="freedom-browser-app"
      className={`relative flex flex-col h-screen w-screen overflow-hidden text-white font-sans select-none ${
        isPerformanceMode || !settings.uiAnimationsEnabled ? 'performance-mode' : ''
      }`}
      style={{
        backgroundColor: getBackgroundColor(),
        '--theme-accent': settings.palette?.accentColor || '#10b981',
        '--theme-bg': settings.applyThemeToBackground
          ? (settings.palette?.mainBg || '#06080b')
          : '#06080b',
        '--theme-header': settings.palette?.headerBg || '#090b10',
        '--theme-surface': settings.palette?.cardBg || '#12161f',
        '--theme-border': settings.palette?.borderColor || '#232b3b',
        '--theme-text': settings.palette?.textColor || '#f8fafc',
        ...paletteToTokens(settings.palette),
        // Height of the chrome above the page (tab strip + docked toolbar / sidebar) for drawers & popovers
        '--fb-top-chrome': `calc(var(--fb-tabbar-h) + ${(settings.toolbarDock ?? 'top') === 'top' ? 'var(--fb-toolbar-h)' : '0px'} + ${(settings.sidebarDock ?? 'left') === 'top' ? '40px' : '0px'})`,
      } as React.CSSProperties}
    >
      {/* Moving Subtle Stars Canvas Background (Disabled in Performance Mode or when toggled off) */}
      <StarCanvas
        enabled={
          !isPerformanceMode &&
          settings.starAnimationEnabled &&
          settings.backgroundParticlesEnabled &&
          activeTab?.url === 'freedom://newtab'
        }
        density={settings.starDensity}
        intensity={settings.animationIntensity}
        particleColor={settings.palette?.particleColor || settings.palette?.accentColor}
      />

      {/* Custom Background Image Layer */}
      {settings.customBackgroundImage && (
        <div
          className="absolute inset-0 pointer-events-none z-0"
          style={{
            backgroundImage: `url(${settings.customBackgroundImage})`,
            backgroundPosition: 'center',
            backgroundRepeat: 'no-repeat',
            backgroundSize:
              settings.backgroundImageScale === 'stretch'
                ? '100% 100%'
                : settings.backgroundImageScale === 'contain'
                ? 'contain'
                : settings.backgroundImageScale === 'center'
                ? 'auto'
                : 'cover',
            opacity: (settings.backgroundImageOpacity ?? 100) / 100,
            filter:
              settings.blurEffectsEnabled && (settings.backgroundImageBlur ?? 0) > 0
                ? `blur(${settings.backgroundImageBlur}px)`
                : 'none',
          }}
        />
      )}

      {/* Top Chrome: Tabs Bar, Navigation, Bookmarks (Hidden completely in F11 Fullscreen mode) */}
      {!isFullScreen && (
        <>
          <TabBar
            tabs={tabs}
            activeTabId={activeTabId}
            onSelectTab={handleSelectTab}
            onCloseTab={handleCloseTab}
            onNewTab={() => handleNewTab()}
            onDropData={(data) => {
              const url = SearchEngineService.resolveDroppedData(data, settings.defaultSearchEngine);
              if (url) handleNewTab(url, { isPrivate: activeTab?.isPrivate });
              return Boolean(url);
            }}
            headerColorClass={getHeaderColorClass()}
            onRestoreClosedTab={handleRestoreClosedTab}
            onSearchTabs={() => setIsTabSearchOpen((prev) => !prev)}
            closedTabsCount={closedTabsCount}
            onSortTabs={handleSortTabs}
            activeSortMode={activeSortMode}
            onDuplicateTab={handleDuplicateTab}
            onReloadTab={handleReloadTab}
            onSuspendTab={handleSuspendTab}
            onSuspendTabs={handleSuspendTabs}
            onCloseTabsFromSite={handleCloseTabsFromSite}
            onCloseOtherTabs={handleCloseOtherTabs}
            onCloseTabsToRight={handleCloseTabsToRight}
            splitViewState={splitViewState}
            onOpenInSplitView={handleOpenInSplitView}
            onCloseWindow={handleAttemptClose}
            onToggleMuteTab={handleToggleMuteTab}
            onPictureInPicture={handlePictureInPicture}
            groups={tabGroups}
            onCreateGroup={handleCreateGroup}
            onAddToGroup={handleAddToGroup}
            onRemoveFromGroup={handleRemoveFromGroup}
            onUngroup={handleUngroup}
            onUpdateGroup={handleUpdateGroup}
            onToggleGroupCollapsed={handleToggleGroupCollapsed}
            onCloseGroup={handleCloseGroup}
            onNewTabInGroup={handleNewTabInGroup}
            onMoveTab={handleMoveTab}
            onMoveTabToGroup={handleMoveTabToGroup}
            onMoveTabToEnd={handleMoveTabToEnd}
            onMoveGroup={handleMoveGroup}
            onTabDragChange={setIsTabDragging}
          />

          {toolbarDock === 'top' && navigationBar}

          {/* Freedom RAM Control Popover */}
          <FRCPopover
            isOpen={isFRCPopoverOpen}
            onClose={() => setIsFRCPopoverOpen(false)}
            tabs={tabs}
            activeTabId={activeTabId}
            onHibernateTab={handleHibernateTab}
            onNavigate={handleNavigate}
          />

          {/* Bookmarks Bar */}
          <BookmarksBar
            bookmarks={bookmarks}
            folders={bookmarkFolders}
            onNavigate={handleNavigate}
            onOpenBookmarksManager={(folderId) => {
              setBookmarksInitialFolder(folderId);
              setIsBookmarksOpen(true);
            }}
            isTabDragging={isTabDragging}
            onDropTab={(tabId) => handleBookmarkTab(tabId, 'bar')}
          />
        </>
      )}

      {/* Sidebar + Primary Browser Content Viewport */}
      <div className="relative flex flex-1 min-h-0 w-full">
      {!isFullScreen && toolbarDock === 'left' && navigationBar}
      <div className="relative flex flex-col flex-1 min-w-0 min-h-0">
      {!isFullScreen && sidebarDock === 'top' && sidebarRail}
      <div className="relative flex flex-1 min-h-0 w-full">
      {!isFullScreen && sidebarDock === 'left' && sidebarRail}
      <div className="relative flex-1 min-w-0 overflow-hidden z-10">
        <WebviewContainer
          activeTab={activeTab}
          tabs={tabs}
          onNavigate={handleNavigate}
          onReload={handleReload}
          onWakeTab={handleWakeTab}
          onHibernateTab={handleHibernateTab}
          onTerminateTab={handleTerminateTab}
          onTabTitleChange={handleTabTitleChange}
          onTabFaviconChange={handleTabFaviconChange}
          onTabLoadingChange={handleTabLoadingChange}
          onTabNavigationChange={handleTabNavigationChange}
          onNewTabRequested={handleNewTab}
          defaultSearchEngine={settings.defaultSearchEngine}
          palette={settings.palette}
          isPerformanceMode={isPerformanceMode}
          isEditingLayout={isEditingLayout}
          onOpenSettings={() => setIsSettingsOpen(true)}
          showNewTabSettingsIcon={settings.showNewTabSettingsIcon}
          showFreedomIcon={settings.showFreedomIcon}
          onFoundInPage={handleFoundInPage}
          onTabZoomChange={handleTabZoomChange}
          splitViewState={splitViewState}
          onSelectPane={handleSelectPane}
          onClosePane={handleClosePane}
          onDividerChange={handleDividerChange}
          onPaneNavigate={handlePaneNavigate}
          onPaneBack={handlePaneBack}
          onPaneForward={handlePaneForward}
          onPaneReload={handlePaneReload}
          onSwitchPaneTab={handleSwitchPaneTab}
          onNewTabInPane={handleNewTabInPane}
          onSelectLayout={handleSelectLayout}
          onAddPane={handleAddPane}
          onResetDividers={handleResetDividers}
          onExitSplitView={handleToggleSplitView}
        />

        {/* Find In Page Overlay */}
        <FindInPageBar
          isOpen={findState.isOpen}
          onClose={handleCloseFind}
          onFind={handleFind}
          activeMatchOrdinal={findState.activeMatchOrdinal}
          numberOfMatches={findState.numberOfMatches}
          searchText={findState.text}
          setSearchText={(text) => setFindState((prev) => ({ ...prev, text }))}
        />

        {isTabsOverviewOpen && (
          <TabsOverview
            tabs={tabs}
            activeTabId={activeTabId}
            onSelectTab={handleSelectTab}
            onCloseTab={handleCloseTab}
            onNewTab={() => handleNewTab()}
            onSort={() => handleSortTabs('site')}
            onClose={() => setIsTabsOverviewOpen(false)}
          />
        )}
      </div>
      {!isFullScreen && sidebarDock === 'right' && sidebarRail}
      </div>
      {!isFullScreen && sidebarDock === 'bottom' && sidebarRail}
      </div>
      {!isFullScreen && toolbarDock === 'right' && navigationBar}
      </div>
      {!isFullScreen && toolbarDock === 'bottom' && navigationBar}

      {isTabSearchOpen && (
        <TabSearch
          tabs={tabs}
          activeTabId={activeTabId}
          closedTabs={SessionService.getRecentlyClosed()}
          onSelectTab={handleSelectTab}
          onCloseTab={handleCloseTab}
          onReopen={handleReopenClosedTab}
          onClose={() => setIsTabSearchOpen(false)}
        />
      )}

      {isEditingLayout && (
        <LayoutEditBar
          onReset={() => {
            setSettings((prev) => ({ ...prev, sidebarDock: 'left', toolbarDock: 'top' }));
            window.dispatchEvent(new Event(RESET_LAYOUT_EVENT));
          }}
          onDone={() => setIsEditingLayout(false)}
          isNewTabActive={activeTab?.url === 'freedom://newtab'}
          onOpenNewTab={() => handleNewTab()}
        />
      )}

      {dockDrag && (
        <DockDropOverlay
          activeEdge={dockDrag.edge}
          edges={['top', 'bottom', 'left', 'right']}
        />
      )}

      {notice && (
        <div
          key={notice.id}
          id="freedom-notice"
          role="status"
          className={`fixed bottom-5 left-1/2 -translate-x-1/2 z-[9998] max-w-[min(640px,90vw)] px-4 py-2.5 rounded-lg border text-xs shadow-[var(--fb-shadow-pop)] animate-fade-in flex items-center gap-3 ${
            notice.tone === 'error'
              ? 'bg-[var(--fb-surface)] border-rose-500/40 text-rose-200'
              : 'bg-[var(--fb-surface)] border-[var(--fb-border)] text-neutral-100'
          }`}
        >
          <span className="break-all">{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="shrink-0 text-neutral-400 hover:text-white">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* A full-screen page can imitate browser UI: always name the site and the way out */}
      {fullscreenSite !== null && (
        <div
          role="status"
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[9999] px-4 py-2 rounded-lg bg-black/85 border border-white/15 text-xs text-white shadow-lg pointer-events-none"
        >
          {translate(normalizeLanguage(settings.language), 'fullscreen.notice').replace('%s', fullscreenSite)}
        </div>
      )}

      {/* Developer Tools Drawer */}
      {isDevToolsOpen && (
        <DevToolsDrawer
          isOpen={isDevToolsOpen}
          onClose={() => setIsDevToolsOpen(false)}
          activeTab={activeTab}
        />
      )}

      {/* Downloads Popover Drawer */}
      {isDownloadsOpen && (
        <DownloadDrawer
          isOpen={isDownloadsOpen}
          onClose={() => setIsDownloadsOpen(false)}
          downloads={downloads}
          onCancelDownload={async (id) => {
            await nativeBridge.cancelDownload(id);
            setDownloads((prev) =>
              prev.map((d) => (d.id === id ? { ...d, state: 'cancelled' } : d))
            );
          }}
          onClearHistory={() => setDownloads([])}
          onOpenFile={async (item) => {
            const success = await nativeBridge.openDownloadFile(item.filepath);
            if (!success) {
              // File no longer on disk - prune from list
              setDownloads((prev) => prev.filter((d) => d.id !== item.id));
            }
          }}
          onShowInFolder={async (item) => {
            await nativeBridge.showItemInFolder(item.filepath);
          }}
          onOpenInBrowser={async (item) => {
            const viewUrl = await window.electronAPI?.docxViewUrl?.(item.filepath);
            if (viewUrl) {
              handleNewTab(viewUrl, { isPrivate: item.isPrivate });
              setIsDownloadsOpen(false);
            } else {
              setDownloads((prev) => prev.filter((d) => d.id !== item.id));
            }
          }}
          onOpenFolder={async () => {
            await nativeBridge.openDownloadFolder(settings.downloadsLocation);
          }}
          onRemoveItem={handleRemoveDownloadItem}
        />
      )}

      {/* History Drawer */}
      {isHistoryOpen && (
        <HistoryDrawer
          isOpen={isHistoryOpen}
          onClose={() => setIsHistoryOpen(false)}
          onNavigate={handleNavigate}
        />
      )}

      {/* Bookmarks Drawer */}
      {isBookmarksOpen && (
        <BookmarksDrawer
          isOpen={isBookmarksOpen}
          onClose={() => {
            setIsBookmarksOpen(false);
            setBookmarksInitialFolder(undefined);
          }}
          onNavigate={handleNavigate}
          initialFolderId={bookmarksInitialFolder}
          onChange={() => {
            setBookmarks(BookmarkService.getBookmarks());
            setBookmarkFolders(BookmarkService.getFolders());
          }}
          onNotice={showNotice}
          onDropTab={handleBookmarkTab}
        />
      )}

      {/* Task Manager Modal */}
      {isTaskManagerOpen && (
        <TaskManagerModal
          isOpen={isTaskManagerOpen}
          onClose={() => setIsTaskManagerOpen(false)}
          tabs={tabs}
          onTerminateTab={handleTerminateTab}
          onReloadTab={handleReload}
          onSuspendTab={handleSuspendTab}
        />
      )}

      {/* Settings Modal */}

      {isSettingsOpen && (
        <SettingsModal
          isOpen={isSettingsOpen}
          onClose={() => {
            setIsSettingsOpen(false);
            setSettingsInitialTab(undefined);
          }}
          initialTab={settingsInitialTab}
          onEditLayout={() => {
            setIsSettingsOpen(false);
            setSettingsInitialTab(undefined);
            setIsEditingLayout(true);
          }}
          settings={settings}
          onUpdateSettings={(newSettings) =>
            setSettings((prev) => ({ ...prev, ...newSettings }))
          }
          onClearBrowsingData={async () => {
            await clearAllBrowsingData();
            setDownloads((prev) => prev.filter((d) => d.state === 'progressing'));
            setClosedTabsCount(0);
          }}
          onRelaunch={handleRelaunch}
        />
      )}

      {/* About Modal */}
      {isAboutOpen && (
        <AboutModal
          isOpen={isAboutOpen}
          onClose={() => setIsAboutOpen(false)}
          onUpdateAvailable={(update) => {
            setIsAboutOpen(false);
            setAvailableUpdate(update);
          }}
        />
      )}

      {availableUpdate && (
        <UpdateDialog
          key={availableUpdate.version}
          update={availableUpdate}
          activeDownloads={downloads.filter((d) => d.state === 'progressing').length}
          confirmLeave={(action) => guardQuit(() => void afterPopups(action))}
          onBeforeInstall={() => {
            if (settings.restoreTabsAfterRestart || alwaysKeepsTabs(settings)) SessionRestoreService.saveSession(tabs, activeTabId, tabGroupsRef.current);
          }}
          onOpenUrl={(url) => handleNewTab(url)}
          onClose={() => {
            dismissedUpdateVersion.current = availableUpdate.version;
            setAvailableUpdate(null);
          }}
        />
      )}

      {/* Drag & Drop Visual Overlay (covers window and webviews during dragging) */}
      {isDraggingFile && (
        <div className="fixed inset-0 z-50 pointer-events-none bg-black/75 backdrop-blur-sm flex flex-col items-center justify-center border-4 border-dashed border-emerald-500/80 transition-all">
          <div className="p-8 rounded-3xl bg-neutral-900/95 border border-emerald-500/30 shadow-2xl flex flex-col items-center gap-4 text-center max-w-md">
            <div className="w-16 h-16 rounded-2xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shadow-inner">
              <FileCode className="w-8 h-8" />
            </div>
            <div className="flex flex-col gap-1">
              <h3 className="text-lg font-bold text-neutral-100">
                {settings.language === 'ru' ? 'Отпустите файл здесь' : 'Drop File Here'}
              </h3>
              <p className="text-xs text-neutral-400">
                {settings.language === 'ru'
                  ? 'Документ сразу откроется в новой вкладке Freedom Browser'
                  : 'The document will open in a new tab in Freedom Browser'}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Close & Session Restore Confirmation Modal */}
      <CloseConfirmationModal
        isOpen={showCloseConfirmModal}
        tabs={tabs}
        onConfirmCloseWithoutSaving={handleConfirmCloseWithoutSaving}
        onConfirmSaveAndClose={handleConfirmSaveAndClose}
        onCancel={handleCancelClose}
      />

      {leavePrompt && <LeavePageDialog mode={leavePrompt.mode} tabs={leavePrompt.tabs} onAnswer={leavePrompt.answer} />}
      {authRequest && !leavePrompt && (
        <HttpAuthDialog
          key={authRequest.requestId}
          request={authRequest}
          onAnswer={(login) => {
            setAuthRequests((prev) => prev.filter((r) => r.requestId !== authRequest.requestId));
            window.electronAPI?.httpAuth?.answer(authRequest.requestId, login);
          }}
        />
      )}
    </div>
    </OmniboxProvider>
    </PanelProvider>
    </I18nProvider>
  );
}
