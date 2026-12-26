// The tabs the browser starts with: pinned tabs, the saved session, a link opened from another program,
// or the startup page. Pure functions: `npm run test:groups` covers them.
import type { BrowserTab } from '../browser/types';
import type { SavedBrowserSession, SavedTabSession } from './sessionRestoreService';
import type { TabGroup } from './tabGroupService';
import { SearchEngineService } from './searchEngineService';

const NEW_TAB_URL = 'freedom://newtab';

export interface StartupInput {
  /** A link or file the browser was started with */
  openUrl?: string | null;
  /** Kept tabs of the last run; includes the pinned ones */
  session: SavedBrowserSession | null;
  /** Pinned tabs, kept on every close (SessionRestoreService.savePinnedTabs) */
  pinned: SavedTabSession[];
  /** Opened when there is nothing else to show */
  startupUrl: string;
  /** --tabs=N: N demo tabs, for measuring memory and startup */
  demoCount?: number;
  zoomFor: (url: string) => number;
  newId?: () => string;
}

const DEMO_URLS = [
  'https://duckduckgo.com', 'https://github.com', 'https://wikipedia.org', 'https://reddit.com', 'https://news.ycombinator.com',
  'https://developer.mozilla.org', 'https://archlinux.org', 'https://kernel.org', 'https://electronjs.org',
];

export interface StartupTabs {
  tabs: BrowserTab[];
  activeTabId: string;
  groups: TabGroup[];
}

const securityOf = (url: string): BrowserTab['security'] =>
  url.startsWith('https://') || url.startsWith('file://') ? 'secure' : url.startsWith('freedom://') ? 'internal' : 'insecure';

export function freshTab(url: string, id: string, zoomLevel: number): BrowserTab {
  const internal = url.startsWith('freedom://');
  return {
    id,
    title: url === NEW_TAB_URL ? 'New Tab' : SearchEngineService.extractDomain(url),
    url,
    displayUrl: internal ? url : SearchEngineService.formatDisplayUrl(url),
    isLoading: false,
    canGoBack: false,
    canGoForward: false,
    isSuspended: false,
    lastActive: Date.now(),
    isCrashed: false,
    history: [url],
    historyIndex: 0,
    zoomLevel,
    security: securityOf(url),
  };
}

function savedTab(t: SavedTabSession, zoomFor: (url: string) => number): BrowserTab {
  const history = t.history && t.history.length > 0 ? t.history : [t.url];
  const historyIndex = typeof t.historyIndex === 'number' ? t.historyIndex : 0;
  return {
    ...freshTab(t.url, t.id, t.zoomLevel || zoomFor(t.url)),
    ...(t.title ? { title: t.title } : {}),
    ...(t.displayUrl ? { displayUrl: t.displayUrl } : {}),
    favicon: t.favicon,
    canGoBack: historyIndex > 0,
    canGoForward: historyIndex < history.length - 1,
    history,
    historyIndex,
    ...(t.isPinned ? { isPinned: true } : {}),
    ...(typeof t.groupId === 'string' && t.groupId ? { groupId: t.groupId } : {}),
  };
}

export function startupTabs(input: StartupInput): StartupTabs {
  const { openUrl, session, pinned, startupUrl, zoomFor } = input;
  // Never "tab-1": a restored tab may carry that id from its first run
  const newId = input.newId ?? (() => `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  const kept = session && session.tabs.length > 0 ? session : null;
  const restored = (kept ? kept.tabs : pinned.map((t) => ({ ...t, isPinned: true }))).map((t) => savedTab(t, zoomFor));
  const groups = kept?.groups || [];

  if (openUrl || !kept) {
    // A link from another program opens next to the kept tabs, never instead of them
    const url = openUrl || startupUrl;
    const tab = freshTab(url, newId(), zoomFor(url));
    const demo = openUrl ? [] : Array.from({ length: Math.max(0, (input.demoCount || 1) - 1) }, (_, i) => freshTab(DEMO_URLS[i % DEMO_URLS.length], newId(), 100));
    return { tabs: [...restored, tab, ...demo], activeTabId: tab.id, groups };
  }
  const active = restored.find((t) => t.id === kept.activeTabId) || restored[0];
  return { tabs: restored, activeTabId: active.id, groups };
}
