import type * as React from 'react';

declare global {
  /** A newer signed release, as reported by electron/updater.cjs */
  interface FreedomUpdateInfo {
    version: string;
    currentVersion: string;
    notes: { ru: string; en: string };
    releaseUrl: string;
    /** install: this copy can update itself. link: zip / tar.gz, only the release page is offered */
    mode: 'install' | 'link';
    size: number;
  }

  /** Rules for one site; the first value of each is the default */
  interface FreedomSiteRules {
    cookies: 'allow' | 'session' | 'block';
    javascript: 'allow' | 'block';
    fingerprinting: 'on' | 'off';
    /** default: as Settings → Privacy says */
    popups: 'default' | 'allow' | 'block';
  }
  interface FreedomSiteSettings {
    site: string;
    rules: FreedomSiteRules;
    /** Settings → Privacy switch; when off the per-site choice does nothing */
    fingerprintProtection: boolean;
  }

  /** Bookmark tree read by electron/bookmarks-io.cjs */
  type ImportedBookmarkNode =
    | { type: 'url'; title: string; url: string; addedAt?: number; favicon?: string }
    | { type: 'folder'; title: string; children: ImportedBookmarkNode[] };
  interface BookmarkImportResult {
    ok: boolean;
    tree?: { bar: ImportedBookmarkNode[]; other: ImportedBookmarkNode[] };
    counts?: { urls: number; folders: number };
    canceled?: boolean;
    error?: string;
  }

  /** A site or proxy asks for a login (electron/http-auth.cjs) */
  interface HttpAuthRequest {
    requestId: number;
    /** null: asked by a pop-up window */
    webContentsId: number | null;
    host: string;
    isProxy: boolean;
    /** false: the password would travel unencrypted */
    secure: boolean;
    /** The previous answer was not accepted */
    retry: boolean;
  }

  /** The certificate a tab's last load was refused for (electron/main.cjs, certificate-error) */
  interface CertificateErrorInfo {
    url: string;
    host: string;
    /** Chromium's name, e.g. net::ERR_CERT_DATE_INVALID */
    error: string;
    subjectName: string;
    issuerName: string;
    /** Seconds since the epoch */
    validStart: number;
    validExpiry: number;
  }

  /** Installed Chrome extension as reported by electron/extensions.cjs */
  interface FreedomExtensionInfo {
    folder: string;
    id: string;
    name: string;
    description: string;
    version: string;
    manifestVersion: number;
    enabled: boolean;
    icon: string | null;
    popup: string | null;
    options: string | null;
    error: string | null;
  }
}

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      webview: React.DetailedHTMLProps<
        React.HTMLAttributes<HTMLElement> & {
          src?: string;
          autosize?: string;
          nodeintegration?: string;
          plugins?: string;
          preload?: string;
          httpreferrer?: string;
          useragent?: string;
          disablewebsecurity?: string;
          partition?: string;
          allowpopups?: string;
          allowfullscreen?: string;
          webpreferences?: string;
          enableblinkfeatures?: string;
          disableblinkfeatures?: string;
        },
        HTMLElement
      >;
    }
  }
}

declare global {
  interface Window {
    electronAPI?: {
      isElectron: boolean;
      homeDir?: string;
      platform: string;
      invoke: (channel: string, ...args: any[]) => Promise<any>;
      on: (channel: string, listener: (...args: any[]) => void) => () => void;
      getSystemMetrics: () => Promise<any>;
      terminateProcess: (pid: number) => Promise<boolean>;
      openDevTools: () => Promise<boolean>;
      openDownloadFolder?: (folder?: string) => Promise<boolean>;
      getDefaultDownloadDir?: () => Promise<string>;
      setDownloadsDir?: (dir: string) => Promise<boolean>;
      chooseDownloadDir?: () => Promise<string | null>;
      setLanguage?: (lang: string) => Promise<boolean>;
      startDownload: (options: { url: string; suggestedFilename?: string }) => Promise<boolean>;
      setTitle: (title: string) => Promise<void>;
      closeApp: () => Promise<void>;
      pickCustomBackground: () => Promise<string | null>;
      setBrowserMode: (mode: 'performance' | 'quality') => Promise<boolean>;
      setDownloadSpeedLimit?: (kbps: number) => Promise<number>;
      certificateError?: {
        info: (webContentsId: number, url: string) => Promise<CertificateErrorInfo | null>;
        allow: (webContentsId: number, url: string) => Promise<boolean>;
      };
      /** HTTPS-only mode: the http address a failed https page was upgraded from */
      httpsOnly?: {
        info: (webContentsId: number, url: string) => Promise<{ httpUrl: string; host: string } | null>;
        /** Stops upgrading this host until the browser closes; resolves to the http address to load */
        allowHttp: (webContentsId: number, url: string) => Promise<string | null>;
      };
      /** Toggles picture in picture for the playing (or largest) video of a tab */
      pictureInPicture?: (webContentsId: number) => Promise<'entered' | 'exited' | 'none'>;
      docxViewUrl?: (filePath: string) => Promise<string | null>;
      bookmarks?: {
        listSources: () => Promise<Array<{ id: string; browser: string; profile: string; kind: 'chromium' | 'firefox' }>>;
        importSource: (id: string) => Promise<BookmarkImportResult>;
        importFile: () => Promise<BookmarkImportResult>;
        exportHtml: (data: {
          bookmarks: unknown[];
          folders: unknown[];
          barTitle?: string;
          otherTitle?: string;
        }) => Promise<{ ok: boolean; path?: string; count?: number; canceled?: boolean; error?: string }>;
      };
      sitePermissions?: {
        list: () => Promise<Array<{ origin: string; permission: string; decision: 'allow' | 'block' }>>;
        remove: (origin: string, permission: string) => Promise<boolean>;
      };
      /** "Leave this page?" (electron/page-leave.cjs) */
      pageLeave?: {
        /** Which of these tabs have unsaved changes */
        check: (webContentsIds: number[]) => Promise<number[]>;
        /** The user agreed: their next navigation is not asked about again */
        allow: (webContentsIds: number[]) => Promise<boolean>;
        answer: (requestId: number, leave: boolean) => Promise<boolean>;
      };
      /** Login asked by a site or proxy (electron/http-auth.cjs); null cancels */
      httpAuth?: { answer: (requestId: number, login: { username: string; password: string } | null) => Promise<boolean> };
      printTab?: (webContentsId: number) => Promise<{ ok: boolean; canceled?: boolean; noPrinter?: boolean; error?: string }>;
      saveTabAsPdf?: (webContentsId: number) => Promise<{ ok: boolean; canceled?: boolean; error?: string; id?: string; path?: string; size?: number }>;
      /** Reader view (electron/reader.cjs) */
      reader?: {
        /** Does the page look like an article? */
        check: (webContentsId: number) => Promise<boolean>;
        /** Address of the view, or null when the page has no article */
        open: (webContentsId: number) => Promise<string | null>;
        /** Back to the original page */
        close: (webContentsId: number) => Promise<boolean>;
        setPrefs: (prefs: import('../settings/types').ReaderPrefs) => Promise<boolean>;
      };
      /** Suggestions of a search engine; the template has %s for the query */
      searchSuggest?: (template: string, query: string) => Promise<string[]>;
      /** Closes the sites' pop-up windows before the browser closes; false when the user keeps one */
      closePopups?: () => Promise<boolean>;
      /** Blocked pop-up icon: an entry the user opened leaves the list */
      blockedPopups?: { remove: (webContentsId: number, url?: string) => Promise<boolean> };
      /** Cookies, JavaScript and fingerprint protection for one site (electron/site-settings.cjs) */
      siteSettings?: {
        get: (webContentsId: number) => Promise<FreedomSiteSettings | null>;
        set: (webContentsId: number, key: keyof FreedomSiteRules, value: string) => Promise<FreedomSiteSettings | null>;
        list: () => Promise<Array<{ site: string; key: keyof FreedomSiteRules; value: string }>>;
        remove: (site: string, key: string) => Promise<boolean>;
      };
      updates?: {
        check: () => Promise<{ status: 'none' | 'error'; currentVersion: string } | { status: 'available'; update: FreedomUpdateInfo }>;
        download: () => Promise<{ ok: boolean; error?: string }>;
        cancel: () => Promise<void>;
        install: () => Promise<{ ok: boolean; error?: string }>;
        skip: () => Promise<void>;
      };
      extensions?: {
        list: () => Promise<FreedomExtensionInfo[]>;
        installFolder: () => Promise<string | null>;
        installFile: () => Promise<string | null>;
        installFromStore: (idOrUrl: string) => Promise<string>;
        setEnabled: (folder: string, enabled: boolean) => Promise<void>;
        remove: (folder: string) => Promise<void>;
        open: (folder: string, kind: 'popup' | 'options', anchor?: { x: number; y: number }) => Promise<boolean>;
      };
      setPrivacySettings?: (settings: {
        doNotTrack: boolean;
        blockThirdPartyCookies: boolean;
        popupsBlocked: boolean;
        adBlockEnabled: boolean;
        checkForUpdates?: boolean;
        httpsOnly?: boolean;
        spellcheck?: boolean;
        secureDns?: string;
        secureDnsCustomUrl?: string;
        clearBrowsingDataOnExit?: boolean;
        askWhereToSaveDownloads?: boolean;
        backgroundTabThrottling?: boolean;
        smoothScrolling?: boolean;
        fingerprintProtection?: boolean;
      }) => Promise<unknown>;
      /** Cookies, site storage, cache and auth data of the tabs' profile; extension data is kept */
      clearBrowsingData?: () => Promise<boolean>;
      /** Writes the UI's localStorage to disk soon (throttled), so a crash keeps settings and saved tabs */
      flushUiStorage?: () => Promise<boolean>;
      getHardwareAcceleration?: () => Promise<boolean>;
      setHardwareAcceleration?: (enabled: boolean) => Promise<boolean>;
      /** null = automatic (Chromium decides). Takes effect after a restart. */
      getRendererProcessLimit?: () => Promise<number | null>;
      setRendererProcessLimit?: (limit: number | null) => Promise<boolean>;
      relaunchApp?: () => Promise<void>;
      getUserDataPath?: () => Promise<string>;
      chooseUserDataPath?: () => Promise<string | null>;
      migrateUserDataPath?: (options: { targetPath?: string; migrateExisting: boolean; reset?: boolean }) => Promise<{ success: boolean; newPath?: string; pending?: boolean; error?: string }>;
      getUserDataInfo?: () => Promise<{
        path: string;
        defaultPath: string;
        isDefault: boolean;
        pendingPath: string | null;
        lastError: string | null;
        sizeBytes: number;
        cacheBytes: number;
      }>;
      cancelUserDataMove?: () => Promise<boolean>;
      openUserDataFolder?: () => Promise<string>;
      toggleFullScreen?: () => Promise<boolean>;
      setFullScreen?: (flag: boolean) => Promise<boolean>;
      isFullScreen?: () => Promise<boolean>;
      forceCloseApp?: () => Promise<void>;
    };
  }
}

export {};
