import { BrowserTab } from '../browser/types';
import { TabGroup, sanitizeSavedGroups } from './tabGroupService';

export interface SavedTabSession {
  id: string;
  title: string;
  url: string;
  displayUrl?: string;
  favicon?: string;
  zoomLevel?: number;
  history: string[];
  historyIndex: number;
  isPinned?: boolean;
  groupId?: string;
}

export interface SavedBrowserSession {
  tabs: SavedTabSession[];
  activeTabId: string;
  savedAt: number;
  /** Tab groups: id, name, colour, collapsed; their order is the order of their tabs */
  groups?: TabGroup[];
}

const SAVED_SESSION_KEY = 'freedom_saved_session_v1';
const PINNED_TABS_KEY = 'freedom_pinned_tabs_v1';

export class SessionRestoreService {
  /**
   * Check if there are active tabs worth preserving (non-empty tabs or >1 tabs). Pinned tabs are kept anyway.
   */
  public static hasRestorableTabs(tabs: BrowserTab[]): boolean {
    tabs = (tabs || []).filter((t) => !t.isPrivate && !t.isPinned);
    if (tabs.length === 0) return false;
    // If more than 1 tab, always restorable
    if (tabs.length > 1) return true;
    // If 1 tab, check if it's not a plain empty new tab
    const tab = tabs[0];
    return Boolean(tab && tab.url && !tab.url.startsWith('freedom://newtab') && tab.url !== 'about:blank');
  }

  /**
   * Save session to persistent storage
   */
  public static saveSession(tabs: BrowserTab[], activeTabId: string, groups: TabGroup[] = []): void {
    try {
      const restorableTabs: SavedTabSession[] = tabs.filter((t) => !t.isPrivate).map((t) => ({
        id: t.id,
        title: t.title,
        url: t.url,
        displayUrl: t.displayUrl || t.url,
        favicon: t.favicon,
        zoomLevel: t.zoomLevel || 100,
        history: t.history && t.history.length > 0 ? t.history : [t.url],
        historyIndex: typeof t.historyIndex === 'number' ? t.historyIndex : 0,
        isPinned: Boolean(t.isPinned),
        groupId: t.groupId,
      }));
      // Only groups that keep a tab: private tabs are not saved
      const savedGroupIds = new Set(restorableTabs.map((t) => t.groupId).filter(Boolean));

      const payload: SavedBrowserSession = {
        tabs: restorableTabs,
        activeTabId: activeTabId || (restorableTabs[0]?.id ?? 'tab-1'),
        savedAt: Date.now(),
        groups: groups.filter((g) => savedGroupIds.has(g.id)),
      };

      localStorage.setItem(SAVED_SESSION_KEY, JSON.stringify(payload));
    } catch (err) {
      console.warn('Failed to save browser session:', err);
    }
  }

  /**
   * Retrieve saved session for startup restoration
   */
  public static getSavedSession(): SavedBrowserSession | null {
    try {
      const raw = localStorage.getItem(SAVED_SESSION_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.tabs) && parsed.tabs.length > 0) {
          return { ...parsed, groups: sanitizeSavedGroups(parsed.groups) } as SavedBrowserSession;
        }
      }
    } catch (err) {
      console.warn('Failed to retrieve saved browser session:', err);
    }
    return null;
  }

  /** Pinned tabs come back on every start, whatever closing does with the rest: kept up to date while the browser runs */
  public static pinnedSnapshot(tabs: BrowserTab[]): string {
    const pinned: SavedTabSession[] = tabs.filter((t) => t.isPinned && !t.isPrivate).map((t) => ({
      id: t.id,
      title: t.title,
      url: t.url,
      displayUrl: t.displayUrl || t.url,
      favicon: t.favicon,
      zoomLevel: t.zoomLevel || 100,
      // Only the page itself: where it was before is browsing history
      history: [t.url],
      historyIndex: 0,
      isPinned: true,
    }));
    return JSON.stringify(pinned);
  }

  public static savePinnedTabs(snapshot: string): void {
    try {
      if (snapshot === '[]') localStorage.removeItem(PINNED_TABS_KEY);
      else localStorage.setItem(PINNED_TABS_KEY, snapshot);
    } catch (err) {
      console.warn('Failed to save pinned tabs:', err);
    }
  }

  public static getPinnedTabs(): SavedTabSession[] {
    try {
      const parsed = JSON.parse(localStorage.getItem(PINNED_TABS_KEY) || '[]');
      return Array.isArray(parsed) ? parsed.filter((t) => t && typeof t.id === 'string' && typeof t.url === 'string') : [];
    } catch {
      return [];
    }
  }

  /**
   * Clear saved session (called when user explicitly closes tabs without saving)
   */
  public static clearSavedSession(): void {
    try {
      localStorage.removeItem(SAVED_SESSION_KEY);
    } catch (err) {
      console.warn('Failed to clear saved session:', err);
    }
  }
}
