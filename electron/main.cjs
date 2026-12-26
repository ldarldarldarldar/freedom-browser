// Freedom Browser - entry point of the main process: startup order, single instance, shutdown.
const { app, BrowserWindow, dialog, net, protocol, session } = require('electron');
const path = require('path');
const url = require('url');
const { registerUiScheme, serveUi, migrateUiStorage, UI_PARTITION } = require('./ui-host.cjs');
const { createAdBlocker, STUB_SCHEME_PRIVILEGES } = require('./adblock.cjs');
const { DOCX_SCHEME_PRIVILEGES } = require('./docx-viewer.cjs');

// Reader view (reader.cjs)
const READER_SCHEME_PRIVILEGES = { scheme: 'freedom-reader', privileges: { standard: true, secure: true } };

// Custom schemes and the profile folder come before every other module
registerUiScheme(protocol, [STUB_SCHEME_PRIVILEGES, DOCX_SCHEME_PRIVILEGES, READER_SCHEME_PRIVILEGES]);
const { readStorageConfig, writeStorageConfig } = require('./storage-config.cjs');
require('./startup-switches.cjs');

const { state, handleUi, hostWindowOf, withTimeout } = require('./context.cjs');
const { configureBrowsingSession, desktopChromeUA } = require('./browsing-session.cjs');
const { docxViewer } = require('./documents.cjs');
const { handleDownload } = require('./downloads.cjs');
const { createExtensionManager } = require('./extensions.cjs');
const { confirmExtensionInstall } = require('./extensions-ipc.cjs');
const { extractFileUrlFromArgs } = require('./launch-args.cjs');
const { registerLinuxDesktopIntegration } = require('./linux-desktop.cjs');
const { createPermissionManager } = require('./permissions.cjs');
const { applySecureDns, clearBrowsingSessionData } = require('./privacy.cjs');
const { privacyState } = require('./privacy-state.cjs');
const { clearSessionOnlySites } = require('./site-rules.cjs');
const siteSettingsLib = require('./site-settings.cjs');
const { createUpdater } = require('./updater.cjs');
const { createWindow } = require('./window.cjs');
// These only register handlers
require('./bookmarks-ipc.cjs');
require('./cert-errors.cjs');
require('./http-auth.cjs');
require('./memory.cjs');
require('./print.cjs');
require('./search-suggest.cjs');
require('./tabs.cjs');
require('./ui-actions.cjs');
require('./user-data.cjs');

// Single instance enforcement: forward file open requests to existing window
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (event, commandLine, workingDirectory) => {
    if (state.mainWindow && !state.mainWindow.isDestroyed()) {
      if (state.mainWindow.isMinimized()) state.mainWindow.restore();
      state.mainWindow.show();
      state.mainWindow.focus();

      const targetUrl = extractFileUrlFromArgs(commandLine, workingDirectory);
      if (targetUrl) {
        if (state.mainWindow.webContents.isLoading()) {
          state.mainWindow.webContents.once('did-finish-load', () => {
            state.mainWindow.webContents.send('open-external-url', { url: targetUrl });
          });
        } else {
          state.mainWindow.webContents.send('open-external-url', { url: targetUrl });
        }
      }
    }
  });
}

// Native OS open-file handler (macOS and Linux desktop managers)
app.on('open-file', (event, filePath) => {
  event.preventDefault();
  try {
    const fileUrl = url.pathToFileURL(filePath).toString();
    if (state.mainWindow && !state.mainWindow.isDestroyed()) {
      state.mainWindow.webContents.send('open-external-url', { url: fileUrl });
    } else {
      state.pendingOpenUrl = fileUrl;
    }
  } catch (err) {
    console.warn('Failed to open file via open-file event:', filePath, err);
  }
});

app.on('open-url', (event, rawUrl) => {
  event.preventDefault();
  if (state.mainWindow && !state.mainWindow.isDestroyed()) {
    state.mainWindow.webContents.send('open-external-url', { url: rawUrl });
  } else {
    state.pendingOpenUrl = rawUrl;
  }
});
// Settings → Privacy → Site permissions
handleUi('permissions_list', () => state.permissionManager?.list() || []);
handleUi('permissions_remove', (event, origin, permission) => state.permissionManager?.remove(origin, permission) || false);

// ---- New version check (Settings → Privacy) ----
// Security fixes reach users only through new releases, so tell them. Installing stays a user action:
// the builds are not code-signed, and silently replacing a browser binary needs signatures to be safe.
const EXTENSION_UPDATE_DELAY_MS = 60 * 1000;
const updater = createUpdater({
  app,
  session,
  onAvailable: (update) => state.mainWindow?.webContents.send('update-available', update),
  onProgress: (progress) => state.mainWindow?.webContents.send('update-progress', progress),
  quitApp: () => {
    state.isForceQuitting = true;
    app.quit();
  },
  isAutoCheckEnabled: () => privacyState.checkForUpdates,
  getSkippedVersion: () => readStorageConfig().skippedUpdateVersion,
  setSkippedVersion: (version) => writeStorageConfig({ skippedUpdateVersion: version }),
});
handleUi('update_check', () => updater.check());
handleUi('update_download', () => updater.download());
handleUi('update_cancel', () => updater.cancel());
handleUi('update_install', () => updater.install());
handleUi('update_skip', () => updater.skip());

// Versions before cookie encryption left values in plain text, and Chromium only encrypts a cookie when it is
// next written. Writing them all back once covers the ones a site would otherwise never touch again.
async function encryptOldCookies() {
  if (readStorageConfig().cookiesEncrypted) return;
  try {
    const cookies = await session.defaultSession.cookies.get({});
    for (const c of cookies) {
      const host = c.domain.replace(/^\./, '');
      await session.defaultSession.cookies.set({
        url: `${c.secure ? 'https' : 'http'}://${host}${c.path || '/'}`,
        name: c.name,
        value: c.value,
        ...(c.hostOnly ? {} : { domain: c.domain }),
        path: c.path,
        secure: c.secure,
        httpOnly: c.httpOnly,
        sameSite: c.sameSite,
        ...(c.expirationDate ? { expirationDate: c.expirationDate } : {}),
      }).catch((err) => console.warn('[cookies] could not rewrite one cookie:', err.message));
    }
    await session.defaultSession.cookies.flushStore();
    writeStorageConfig({ cookiesEncrypted: true });
  } catch (err) {
    console.warn('[cookies] encryption pass failed:', err.message);
  }
}

// App lifecycle
app.whenReady().then(async () => {
  app.userAgentFallback = desktopChromeUA;
  session.defaultSession.setUserAgent(desktopChromeUA);
  // Before any tab exists, so restored tabs never resolve names through the system first
  applySecureDns();

  state.siteSettings = siteSettingsLib.createSiteSettings({ app, session });
  state.permissionManager = createPermissionManager({
    app,
    session,
    dialog,
    windowFor: hostWindowOf,
    language: () => state.language,
  });

  // The UI lives in a session of its own: no extensions, no site cookies, no file:// origin shared with tabs
  state.uiSession = session.fromPartition(UI_PARTITION);
  serveUi(state.uiSession, path.join(__dirname, '../dist'));
  state.permissionManager.attachDenyAll(state.uiSession);
  state.uiSession.on('will-download', (...args) => session.defaultSession.emit('will-download', ...args));
  await migrateUiStorage({ app, BrowserWindow, session, uiSession: state.uiSession });
  await encryptOldCookies();

  state.adBlocker = createAdBlocker({ app, net });
  state.adBlocker.setEnabled(privacyState.adBlockEnabled);
  configureBrowsingSession(session.defaultSession);

  // Chrome extensions must be loaded on every start, before any page/webview is created
  state.extensionManager = createExtensionManager({ app, session, net, confirmInstall: confirmExtensionInstall });
  await state.extensionManager.loadAllOnStartup().catch((err) => console.warn('[extensions]', err));
  // "Clear browsing data on exit" also runs at startup: it covers a crash or a killed process
  if (privacyState.clearBrowsingDataOnExit) await withTimeout(clearBrowsingSessionData(), 10000);
  await withTimeout(clearSessionOnlySites(), 10000);
  setTimeout(() => state.extensionManager.updateFromStore().catch((err) => console.warn('[extensions] update check:', err.message)), EXTENSION_UPDATE_DELAY_MS);

  registerLinuxDesktopIntegration();
  session.defaultSession.on('will-download', handleDownload);
  createWindow();
  state.startupComplete = true;
  updater.start();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

// Chromium delays localStorage writes for minutes after a burst of changes: save settings before leaving
let exitDataCleared = false;
app.on('before-quit', (event) => {
  state.uiSession?.flushStorageData();
  const sessionOnly = state.siteSettings?.sessionOnlySites().length > 0;
  if (!state.startupComplete || exitDataCleared || (!privacyState.clearBrowsingDataOnExit && !sessionOnly)) return;
  // Cookies, site data and cache of the tabs (or only of the sites set to "delete on close") go before the browser does
  event.preventDefault();
  exitDataCleared = true;
  const clearing = privacyState.clearBrowsingDataOnExit ? clearBrowsingSessionData() : clearSessionOnlySites();
  withTimeout(clearing, 8000).finally(() => app.quit());
});

app.on('will-quit', () => docxViewer.cleanup());

app.on('window-all-closed', () => {
  // The hidden windows of the startup migration closing is not the user closing the browser
  if (state.startupComplete && process.platform !== 'darwin') {
    app.quit();
  }
});
