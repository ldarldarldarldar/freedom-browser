import type { TabGroupColor } from '../services/tabGroupService';

export type TabLifecycleState = 'active' | 'throttled' | 'frozen' | 'hibernated';

export interface TabSerializedSession {
  url: string;
  title: string;
  favicon?: string;
  history: string[];
  historyIndex: number;
  scrollX?: number;
  scrollY?: number;
  zoomLevel?: number;
  savedAt: number;
  formState?: Record<string, string>;
}

export interface BrowserTab {
  id: string;
  title: string;
  url: string;
  displayUrl: string;
  favicon?: string;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  isSuspended: boolean;
  lifecycleState?: TabLifecycleState;
  lastActive: number;
  isCrashed: boolean;
  crashReason?: string;
  history: string[];
  historyIndex: number;
  zoomLevel: number;
  isAudioPlaying?: boolean;
  isMuted?: boolean;
  security: 'secure' | 'insecure' | 'internal';
  isPinned?: boolean;
  /** Pop-ups the blocker stopped on the current page (address bar icon) */
  blockedPopups?: string[];
  /** Tab group (src/services/tabGroupService.ts) */
  groupId?: string;
  /** Incognito: in-memory session partition, never written to history/session restore */
  isPrivate?: boolean;
  privatePartition?: string;
  accessCount?: number;
  privateMemoryBytes?: number;
  rssMemoryBytes?: number;
  workingSetBytes?: number;
  hasUnsavedForm?: boolean;
  isMediaPlaying?: boolean;
  isPipActive?: boolean;
  serializedSession?: TabSerializedSession;
}

export interface BookmarkFolder {
  id: string;
  name: string;
  parentId?: string;
  createdAt: number;
  /** Set on folders saved from a tab group (GROUP_COLORS) */
  color?: TabGroupColor;
}

export interface Bookmark {
  id: string;
  title: string;
  url: string;
  favicon?: string;
  folderId: string; // 'bar' (Bookmarks Bar) | 'other' (Other Bookmarks) | folder id
  addedAt: number;
}

export interface HistoryItem {
  id: string;
  title: string;
  url: string;
  favicon?: string;
  visitedAt: number;
  visitCount?: number;
}

export interface ClosedTabEntry {
  id: string;
  title: string;
  url: string;
  favicon?: string;
  zoomLevel: number;
  closedAt: number;
  /** The group the tab was in: reopening puts it back while the group exists */
  groupId?: string;
  isPinned?: boolean;
}

export interface DownloadItem {
  id: string;
  isPrivate?: boolean;
  filename: string;
  url: string;
  filepath: string;
  totalBytes: number;
  receivedBytes: number;
  state: 'progressing' | 'completed' | 'paused' | 'cancelled' | 'interrupted';
  startTime: number;
  speedBps: number;
}

export interface DiagnosticLog {
  id: string;
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR' | 'DEBUG';
  category: 'KERNEL' | 'RENDERER' | 'NETWORK' | 'MEMORY' | 'SECURITY';
  message: string;
}

export interface FindInPageState {
  isOpen: boolean;
  text: string;
  activeMatchOrdinal: number;
  numberOfMatches: number;
}
