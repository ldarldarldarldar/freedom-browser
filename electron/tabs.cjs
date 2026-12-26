// Freedom Browser - every page the browser creates: hardening, shortcuts, full screen, context menu.
const { app } = require('electron');
const path = require('path');
const { configureBrowsingSession } = require('./browsing-session.cjs');
const { state } = require('./context.cjs');
const { showContextMenu } = require('./context-menu.cjs');
const { docxViewer } = require('./documents.cjs');
const { originOf } = require('./permissions.cjs');
const { clearBlockedPopups, routeNewWindows } = require('./popups.cjs');
const { watchPage } = require('./page-leave.cjs');
const { privacyState } = require('./privacy-state.cjs');
const { forgetReaderOwner } = require('./reader.cjs');

// Layout-independent letter shortcuts: match the physical key (KeyT) so Ctrl+T/W/... also work
// with Cyrillic and other layouts, where input.key would be 'е', 'ц', ...
function keyIs(input, letter) {
  return input.code === `Key${letter.toUpperCase()}` || (input.key || '').toLowerCase() === letter;
}

// Webview contents creation & security
app.on('web-contents-created', (event, contents) => {
  // Pages see only the public address, never LAN addresses of the machine (also after camera/microphone access)
  contents.setWebRTCIPHandlingPolicy('default_public_interface_only');

  if (contents.getType() === 'window') {
    // Every <webview> gets the hardened preferences and our preload, whatever the renderer asked for
    contents.on('will-attach-webview', (attachEvent, webPreferences, params) => {
      delete webPreferences.preloadURL;
      webPreferences.preload = path.join(__dirname, 'webview-preload.cjs');
      webPreferences.nodeIntegration = false;
      // With the sandbox on this gives no Node: it only runs our preload in iframes too (see its compatibility part)
      webPreferences.nodeIntegrationInSubFrames = true;
      webPreferences.contextIsolation = true;
      webPreferences.webSecurity = true;
      webPreferences.sandbox = true;
      webPreferences.webviewTag = false;
      webPreferences.allowRunningInsecureContent = false;
      // Chromium's built-in PDF viewer: without plugins a PDF link was only downloaded
      webPreferences.plugins = true;
      webPreferences.spellcheck = true;
      // A guest is transparent by default: an unstyled page would put black text on the dark browser window.
      // Opaque, it gets the canvas of its own color scheme: white, or dark for pages that ask for dark.
      webPreferences.transparent = false;
      delete webPreferences.enableBlinkFeatures;
      delete webPreferences.disableBlinkFeatures;
      // Tabs use the default profile or an in-memory incognito partition, never the UI's own session
      const partitionOk = !params.partition || /^freedom-incognito-[a-z0-9]+$/.test(params.partition);
      if (!partitionOk || !/^((https?|file|freedom-docx|freedom-reader):|about:blank$)/.test(params.src || '')) attachEvent.preventDefault();
    });
  }

  if (contents.getType() === 'webview') {
    configureBrowsingSession(contents.session);
    contents.setBackgroundThrottling(privacyState.backgroundTabThrottling);

    // Speaker icon on the tab (src/components/TabBar.tsx): the renderer matches the id to its <webview>
    contents.on('audio-state-changed', ({ audible }) => {
      if (state.mainWindow && !state.mainWindow.isDestroyed()) {
        state.mainWindow.webContents.send('webview-audio-state', { webContentsId: contents.id, audible: Boolean(audible) });
      }
    });

    routeNewWindows(contents);
    watchPage(contents);
    // A new page starts with no blocked pop-ups
    contents.on('did-navigate', () => clearBlockedPopups(contents));

    // Document views (freedom-docx://) open only from the browser itself or from another local document,
    // as Chromium does with file:// — a web page cannot point a tab or a frame at them
    contents.on('will-frame-navigate', (navEvent) => {
      // Reader views open only from the browser itself
      if (/^freedom-reader:/i.test(navEvent.url) && !(navEvent.isMainFrame && /^freedom-reader:/i.test(contents.getURL()))) return navEvent.preventDefault();
      if (!/^freedom-docx:/i.test(navEvent.url)) return;
      const from = navEvent.isMainFrame ? contents.getURL() : '';
      if (!/^(freedom-docx|file):/i.test(from)) navEvent.preventDefault();
    });
    const ownerId = contents.id;
    contents.once('destroyed', () => { docxViewer.forgetOwner(ownerId); forgetReaderOwner(ownerId); });

    // Handle HTML5 Fullscreen API requests from games or video players inside webviews
    contents.on('enter-html-full-screen', () => {
      if (state.mainWindow && !state.mainWindow.isDestroyed()) {
        state.mainWindow.setFullScreen(true);
        state.mainWindow.webContents.send('window-fullscreen-change', true);
        // A full-screen page can draw a fake browser: always say which site it is and how to leave
        state.mainWindow.webContents.send('webview-html-fullscreen', { site: originOf(contents.getURL()) });
      }
    });

    contents.on('leave-html-full-screen', () => {
      if (state.mainWindow && !state.mainWindow.isDestroyed()) {
        state.mainWindow.setFullScreen(false);
        state.mainWindow.webContents.send('window-fullscreen-change', false);
      }
    });

    // Intercept keyboard shortcuts inside webview before page can swallow them
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;

      // Fullscreen Toggle (F11 / Escape)
      if (input.key === 'F11') {
        event.preventDefault();
        if (state.mainWindow && !state.mainWindow.isDestroyed()) {
          const next = !state.mainWindow.isFullScreen();
          state.mainWindow.setFullScreen(next);
        }
        return;
      }

      if (input.key === 'Escape') {
        if (state.mainWindow && !state.mainWindow.isDestroyed() && state.mainWindow.isFullScreen()) {
          event.preventDefault();
          state.mainWindow.setFullScreen(false);
          return;
        }
      }

      if (input.key === 'F9' && !input.control && !input.alt && !input.shift && !input.meta) {
        event.preventDefault();
        state.mainWindow?.webContents.send('webview-shortcut', 'reader');
        return;
      }

      const isCtrl = process.platform === 'darwin' ? input.meta : input.control;
      if (!isCtrl) return;

      // Zoom In: Ctrl + + / Ctrl + = / NumpadAdd
      if (
        input.key === '+' ||
        input.key === '=' ||
        input.key === 'Add' ||
        input.code === 'Equal' ||
        input.code === 'NumpadAdd'
      ) {
        event.preventDefault();
        if (state.mainWindow && !state.mainWindow.isDestroyed()) {
          state.mainWindow.webContents.send('webview-zoom-in');
        }
        return;
      }

      // Zoom Out: Ctrl + - / Ctrl + _ / NumpadSubtract
      if (
        input.key === '-' ||
        input.key === '_' ||
        input.key === 'Subtract' ||
        input.code === 'Minus' ||
        input.code === 'NumpadSubtract'
      ) {
        event.preventDefault();
        if (state.mainWindow && !state.mainWindow.isDestroyed()) {
          state.mainWindow.webContents.send('webview-zoom-out');
        }
        return;
      }

      // Zoom Reset: Ctrl + 0 / Numpad0
      if (input.key === '0' || input.code === 'Digit0' || input.code === 'Numpad0') {
        event.preventDefault();
        if (state.mainWindow && !state.mainWindow.isDestroyed()) {
          state.mainWindow.webContents.send('webview-zoom-reset');
        }
        return;
      }

      // Essential browser navigation shortcuts forwarded to main window
      if (keyIs(input, 't') && !input.shift) {
        event.preventDefault();
        state.mainWindow?.webContents.send('webview-shortcut', 'new-tab');
        return;
      }
      if (keyIs(input, 'n') && input.shift) {
        event.preventDefault();
        state.mainWindow?.webContents.send('webview-shortcut', 'new-private-tab');
        return;
      }
      if (keyIs(input, 'w')) {
        event.preventDefault();
        state.mainWindow?.webContents.send('webview-shortcut', 'close-tab');
        return;
      }
      if (keyIs(input, 't') && input.shift) {
        event.preventDefault();
        state.mainWindow?.webContents.send('webview-shortcut', 'restore-tab');
        return;
      }
      if (keyIs(input, 'a') && input.shift) {
        event.preventDefault();
        state.mainWindow?.webContents.send('webview-shortcut', 'search-tabs');
        return;
      }
      if (keyIs(input, 'l')) {
        event.preventDefault();
        state.mainWindow?.webContents.send('webview-shortcut', 'focus-url');
        return;
      }
      if (keyIs(input, 'f')) {
        event.preventDefault();
        state.mainWindow?.webContents.send('webview-shortcut', 'find-in-page');
        return;
      }
      if (keyIs(input, 'h')) {
        event.preventDefault();
        state.mainWindow?.webContents.send('webview-shortcut', 'open-history');
        return;
      }
      if (keyIs(input, 'd')) {
        event.preventDefault();
        state.mainWindow?.webContents.send('webview-shortcut', 'toggle-bookmark');
        return;
      }
      if (keyIs(input, 'j')) {
        event.preventDefault();
        state.mainWindow?.webContents.send('webview-shortcut', 'open-downloads');
        return;
      }
      if (keyIs(input, 'p') && !input.shift) {
        event.preventDefault();
        state.mainWindow?.webContents.send('webview-shortcut', 'print');
        return;
      }
      if (keyIs(input, 'o')) {
        event.preventDefault();
        state.mainWindow?.webContents.send('webview-shortcut', 'open-file');
        return;
      }
      if (keyIs(input, 'r')) {
        event.preventDefault();
        state.mainWindow?.webContents.send('webview-shortcut', input.shift ? 'hard-reload' : 'reload');
        return;
      }
    });

    contents.on('context-menu', (event, params) => {
      event.preventDefault();
      showContextMenu(contents, params);
    });
  }
});
