/** Built-in engines have fixed ids (src/settings/defaults.ts), added ones a generated id */
export type SearchEngineId = string;

export interface SearchEngine {
  id: SearchEngineId;
  name: string;
  /** %s is the query, %l the interface language ("ru"), e.g. "https://duckduckgo.com/?q=%s" */
  searchUrl: string;
  /** "yt cats" in the address bar searches this engine; empty = no command */
  keyword: string;
  /** Suggestions in the OpenSearch format; only built-in engines have it */
  suggestUrl?: string;
}

export type BrowserMode = 'performance' | 'quality';

export type BackgroundColorOption = 'black' | 'dark-green' | 'dark-blue' | 'custom';
export type HeaderColorOption = 'black' | 'dark-green' | 'dark-blue' | 'crimson' | 'light' | 'custom';
export type StarDensity = 'low' | 'medium' | 'high';
export type AnimationIntensity = 'subtle' | 'normal' | 'energetic' | 'paused';
export type BackgroundImageScale = 'cover' | 'contain' | 'stretch' | 'center';

export type ThemePresetId =
  | 'graphite'
  | 'midnight'
  | 'forest'
  | 'ocean'
  | 'violet'
  | 'crimson'
  | 'amber'
  | 'monochrome'
  | 'mint'
  | 'midnight-amber'
  | 'arctic-blue'
  | 'custom';

export interface ThemePalette {
  accentColor: string;
  mainBg: string;
  secondaryBg: string;
  sidebarBg: string;
  headerBg: string;
  cardBg: string;
  cardHoverBg: string;
  textColor: string;
  secondaryTextColor: string;
  borderColor: string;
  inputBg: string;
  buttonBg: string;
  buttonHoverBg: string;
  focusColor: string;
  linkColor: string;
  selectionColor: string;
  quickAccessCardBg: string;
  quickAccessIconBg: string;
  scrollbarColor: string;
  particleColor: string;
  glowColor: string;
  shadowIntensity: number; // 0 - 100
}

/** Reader view (src/settings/reader.ts) */
export interface ReaderPrefs {
  font: 'sans' | 'serif';
  /** Text size in px */
  size: number;
  width: 'narrow' | 'medium' | 'wide';
  theme: 'light' | 'sepia' | 'dark';
}

export type DockEdge = 'top' | 'bottom' | 'left' | 'right';

export type CloseTabsAction = 'ask' | 'save' | 'discard';
export type SecureDnsChoice = 'off' | 'cloudflare' | 'quad9' | 'adguard' | 'mullvad' | 'custom';

export interface BrowserSettings {
  /** Where the left navigation rail and the address toolbar are docked (drag & drop) */
  sidebarDock?: DockEdge;
  toolbarDock?: DockEdge;
  /** Shared cap for all active downloads in KB/s; 0 = unlimited */
  downloadSpeedLimitKBps?: number;
  uiDesignVersion?: number;
  /** Set once the 0.6.5 switch of the default search engine to Startpage has been applied to this profile */
  startpageDefaultApplied?: boolean;
  // Main Settings
  defaultSearchEngine: SearchEngineId;
  /** Search engines and their commands (Settings → Search) */
  searchEngines: SearchEngine[];
  /** Send what is typed in the address bar to the search engine for suggestions; never in incognito */
  searchSuggestions: boolean;
  /** Home button, and startup / new tabs when they are set to the home page (src/settings/startup.ts) */
  homepage: string;
  /** What opens at startup; 'restore-session' also keeps the tabs on every close */
  startupBehavior: 'new-tab' | 'homepage' | 'restore-session';
  /** What a new tab (Ctrl+T, +) opens */
  newTabBehavior: 'blank' | 'freedom-new-tab' | 'homepage';
  downloadsLocation: string;
  /** A save dialog for every download instead of saving to downloadsLocation (electron/main.cjs will-download) */
  askWhereToSaveDownloads: boolean;
  language: string;
  hardwareAcceleration: boolean;
  /** Animated scrolling in pages; a Chromium switch, applied after a restart */
  smoothScrolling: boolean;
  /** Canvas/WebGL noise, window-sized screen, no font list (electron/fingerprint-shield.cjs); sites can be excluded */
  fingerprintProtection: boolean;
  /** "Restart now" in Settings and installing an update bring the open tabs back */
  restoreTabsAfterRestart: boolean;
  /** Closing the browser with open tabs: ask every time, or keep / close them without asking */
  onCloseWithTabs: CloseTabsAction;
  /** Spelling underlines and suggestions in text fields (Russian and English) */
  spellcheck: boolean;
  /** Font, size, width and background of the reader view */
  readerView: ReaderPrefs;

  // Performance Mode (Performance vs Quality)
  browserMode: BrowserMode;

  // Privacy: Default Zero Telemetry & High Privacy
  blockThirdPartyCookies: boolean;
  doNotTrack: boolean;
  /** History, downloads list, cookies, site data and cache are deleted when the browser closes (and at the next start) */
  clearBrowsingDataOnExit: boolean;
  popupsBlocked: boolean;
  /** Built-in ad & tracker blocker (electron/adblock.cjs) */
  adBlockEnabled: boolean;
  checkForUpdates: boolean;
  /** Top-level http:// pages are opened over https://, with a warning when the site has no https */
  httpsOnly: boolean;
  /** DNS over HTTPS provider, or 'off' for the system resolver */
  secureDns: SecureDnsChoice;
  /** DoH template used when secureDns is 'custom' */
  secureDnsCustomUrl: string;

  // Telemetry & Diagnostics (strictly local, off by default)
  localDiagnosticLogs: boolean;

  // Visual Customization & Toggles
  theme: 'dark' | 'black-space' | 'cyber-mint';
  themePreset: ThemePresetId;
  palette: ThemePalette;

  backgroundColor: BackgroundColorOption;
  customBackgroundColor: string;
  applyThemeToBackground: boolean;
  headerColor: HeaderColorOption;

  // Individual Visual Feature Toggles
  starAnimationEnabled: boolean;
  backgroundParticlesEnabled: boolean;
  uiAnimationsEnabled: boolean;
  blurEffectsEnabled: boolean;
  starDensity: StarDensity;
  animationIntensity: AnimationIntensity;

  // UI Badges
  showNewTabSettingsIcon?: boolean;
  showFreedomIcon?: boolean;

  // Custom Background Image
  customBackgroundImage: string | null;
  backgroundImageOpacity: number; // 0 - 100
  backgroundImageBlur: number; // 0 - 20 (px)
  backgroundImageScale: BackgroundImageScale;

  // Memory & Resource Management (tab unloading lives in the FRC settings, src/services/frcService.ts)
  /** Chromium slows timers and animations in tabs that are not shown */
  backgroundTabThrottling: boolean;
}
