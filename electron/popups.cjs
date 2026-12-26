// Freedom Browser - links and scripts that open new tabs or windows, and the pop-up blocker.
const { session, webContents } = require('electron');
const path = require('path');
const { state, handleUi } = require('./context.cjs');
const { isWebTabUrl, lastInputAt, popupPages } = require('./contents.cjs');
const { mayClosePopup, watchPage } = require('./page-leave.cjs');
const { closePopupWindows, createPopupWindow } = require('./popup-window.cjs');
const { privacyState } = require('./privacy-state.cjs');
const { siteRules } = require('./site-rules.cjs');

// Pop-ups the blocker stopped in each tab, shown behind the icon in the address bar until the tab navigates
const blockedPopups = new Map(); // webview webContents id -> [url]
function sendBlockedPopups(contents) {
  if (!state.mainWindow || state.mainWindow.isDestroyed()) return;
  state.mainWindow.webContents.send('webview-popups-blocked', { webContentsId: contents.id, urls: blockedPopups.get(contents.id) || [] });
}
function notePopupBlocked(contents, targetUrl) {
  // Pop-ups opened by a pop-up window have no address bar to show them in
  if (contents.getType() !== 'webview') return;
  if (!blockedPopups.has(contents.id)) contents.once('destroyed', () => blockedPopups.delete(contents.id));
  const list = (blockedPopups.get(contents.id) || []).filter((u) => u !== targetUrl);
  blockedPopups.set(contents.id, [...list, targetUrl].slice(-20));
  sendBlockedPopups(contents);
}
function clearBlockedPopups(contents) {
  if (!blockedPopups.get(contents.id)?.length) return;
  blockedPopups.set(contents.id, []);
  sendBlockedPopups(contents);
}

// Blocked pop-up icon → "Open": it leaves the list (the UI opens it in a tab)
handleUi('popups_blocked_remove', (event, webContentsId, targetUrl) => {
  const id = Number(webContentsId);
  const list = blockedPopups.get(id);
  if (!list) return false;
  blockedPopups.set(id, typeof targetUrl === 'string' ? list.filter((u) => u !== targetUrl) : []);
  const wc = webContents.fromId(id);
  if (wc && !wc.isDestroyed()) sendBlockedPopups(wc);
  return true;
});

// The browser is about to close or restart: pop-up windows go first. False: the user keeps one with unsaved changes.
handleUi('popups_close_all', () => closePopupWindows());

// target=_blank, Ctrl/middle click and window.open from tab pages and their popups
function routeNewWindows(pageContents) {
  // Popup blocker: like Chrome, a page may only open tabs/windows right after the user clicked or
  // pressed a key in it (input-event also covers iframes, e.g. "Sign in with Google" buttons)
  let lastUserInput = 0;
  pageContents.on('input-event', (inputEvent, input) => {
    if (/^(mouseDown|mouseUp|keyDown|rawKeyDown|touchStart|touchEnd|gestureTap)$/.test(input.type)) {
      lastUserInput = Date.now();
      lastInputAt.set(pageContents, lastUserInput);
    }
  });

  // Links that ask for a new tab/window (target=_blank, Ctrl/middle click, window.open).
  // Electron would otherwise open them in a bare BrowserWindow.
  pageContents.setWindowOpenHandler(({ url: targetUrl, disposition }) => {
    // window.open('') / 'about:blank': sign-in flows (SoundCloud → Google/Apple/Facebook) open an empty window and
    // send it to the provider afterwards. Only a script does that, so it becomes a pop-up window that keeps opener.
    const blankWindow = !targetUrl || targetUrl === 'about:blank';
    if (!blankWindow && !isWebTabUrl(targetUrl, pageContents)) return { action: 'deny' };
    // Site rule (lock popover / blocked pop-up icon) first, then Settings → Privacy
    const rule = siteRules(pageContents.session, pageContents.getURL()).popups;
    const blocking = rule === 'block' || (rule !== 'allow' && privacyState.popupsBlocked);
    if (blocking && Date.now() - lastUserInput > 1500) {
      if (!blankWindow) notePopupBlocked(pageContents, targetUrl);
      return { action: 'deny' };
    }
    if (disposition === 'save-to-disk' && !blankWindow) {
      pageContents.downloadURL(targetUrl);
      return { action: 'deny' };
    }
    // Shift+click / window.open with size features: a real popup window (electron/popup-window.cjs) built around
    // the page Chromium created, so sign-in and payment flows keep window.opener
    if (disposition === 'new-window' || blankWindow) {
      return {
        action: 'allow',
        // As in Chrome: closing the tab must not take the window, and the text typed in it, along
        outlivesOpener: true,
        overrideBrowserWindowOptions: {
          webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, nodeIntegrationInSubFrames: true, preload: path.join(__dirname, 'webview-preload.cjs'), spellcheck: true },
        },
        createWindow: (options) => createPopupWindow({
          options,
          icon: process.platform === 'win32' ? path.join(__dirname, '../build/icons/icon.ico') : path.join(__dirname, '../build/icons/icon.png'),
          language: () => state.language,
          mayClose: mayClosePopup,
          onPage: (popupContents) => {
            popupPages.add(popupContents);
            routeNewWindows(popupContents);
            watchPage(popupContents);
          },
        }),
      };
    }
    // Ctrl+click and middle click open in the background (Ctrl+Shift+click in the foreground)
    state.mainWindow?.webContents.send('webview-open-tab', {
      url: targetUrl,
      active: disposition !== 'background-tab',
      isPrivate: pageContents.session !== session.defaultSession,
    });
    return { action: 'deny' };
  });
}

module.exports = { clearBlockedPopups, routeNewWindows };
