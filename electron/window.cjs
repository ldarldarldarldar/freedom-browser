// Freedom Browser - the main window and its controls.
const { app, BrowserWindow } = require('electron');
const os = require('os');
const path = require('path');
const { isDev, state, handleUi } = require('./context.cjs');
const { extractFileUrlFromArgs } = require('./launch-args.cjs');
const { closePopupWindows } = require('./popup-window.cjs');
const { UI_ORIGIN } = require('./ui-host.cjs');

function createWindow() {
  const iconPath = process.platform === 'win32'
    ? path.join(__dirname, '../build/icons/icon.ico')
    : path.join(__dirname, '../build/icons/icon.png');

  state.mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    // Small enough to snap to half of a 1366/1280 px screen: a wider minimum pushes the window's right edge off screen
    minWidth: 560,
    minHeight: 500,
    backgroundColor: '#0c0e10',
    title: 'Freedom Browser',
    icon: iconPath,
    frame: false, // Completely eliminates OS title bar and native borders (Frameless window)
    titleBarStyle: 'hidden',
    autoHideMenuBar: true,
    webPreferences: {
      session: state.uiSession,
      preload: path.join(__dirname, 'preload.cjs'),
      webviewTag: true,
      nodeIntegration: false,
      contextIsolation: true,
      spellcheck: false, // Disables background spellcheck memory footprint
      sandbox: true,
      additionalArguments: [`--freedom-home-dir=${encodeURIComponent(os.homedir())}`],
    },
  });

  state.mainWindow.on('maximize', () => {
    if (state.mainWindow && !state.mainWindow.isDestroyed()) {
      state.mainWindow.webContents.send('window-maximized-change', true);
    }
  });

  state.mainWindow.on('unmaximize', () => {
    if (state.mainWindow && !state.mainWindow.isDestroyed()) {
      state.mainWindow.webContents.send('window-maximized-change', false);
    }
  });

  state.mainWindow.on('enter-full-screen', () => {
    if (state.mainWindow && !state.mainWindow.isDestroyed()) {
      state.mainWindow.webContents.send('window-fullscreen-change', true);
    }
  });

  state.mainWindow.on('leave-full-screen', () => {
    if (state.mainWindow && !state.mainWindow.isDestroyed()) {
      state.mainWindow.webContents.send('window-fullscreen-change', false);
    }
  });

  state.mainWindow.on('close', (event) => {
    if (!state.isForceQuitting) {
      event.preventDefault();
      if (state.mainWindow && !state.mainWindow.isDestroyed()) {
        state.mainWindow.webContents.send('request-app-close');
      }
    }
  });

  state.mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') {
      event.preventDefault();
      if (state.mainWindow && !state.mainWindow.isDestroyed()) {
        const next = !state.mainWindow.isFullScreen();
        state.mainWindow.setFullScreen(next);
      }
      return;
    }
    if (input.key === 'Escape' && state.mainWindow && !state.mainWindow.isDestroyed() && state.mainWindow.isFullScreen()) {
      event.preventDefault();
      state.mainWindow.setFullScreen(false);
      return;
    }
  });

  const fileOrUrlArg = state.pendingOpenUrl || extractFileUrlFromArgs(process.argv);
  const tabsCountArg = process.argv.find((a) => a.startsWith('--tabs='));
  const query = {};
  if (fileOrUrlArg) query.openUrl = fileOrUrlArg;
  if (tabsCountArg) query.tabCount = tabsCountArg.split('=')[1];
  state.pendingOpenUrl = null;

  if (isDev) {
    const devUrl = new URL('http://localhost:3000');
    if (query.openUrl) devUrl.searchParams.set('openUrl', query.openUrl);
    if (query.tabCount) devUrl.searchParams.set('tabCount', query.tabCount);
    state.mainWindow.loadURL(devUrl.toString());
  } else {
    const uiUrl = new URL(`${UI_ORIGIN}/index.html`);
    for (const [key, value] of Object.entries(query)) uiUrl.searchParams.set(key, value);
    state.mainWindow.loadURL(uiUrl.toString());
  }

  // CI smoke test (`--smoke-test`): verify the renderer UI mounted, then exit with a status code
  if (process.argv.includes('--smoke-test')) {
    const finish = (ok, info) => {
      console.log(`[smoke-test] ${ok ? 'PASS' : 'FAIL'} ${info || ''}`);
      app.exit(ok ? 0 : 1);
    };
    const timer = setTimeout(() => finish(false, 'timeout'), 45000);
    state.mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          const result = await state.mainWindow.webContents.executeJavaScript(
            "JSON.stringify({ title: document.title, sidebar: !!document.getElementById('browser-sidebar'), omnibox: !!document.getElementById('browser-omnibar-input') })"
          );
          const parsed = JSON.parse(result);
          clearTimeout(timer);
          finish(parsed.sidebar && parsed.omnibox, result);
        } catch (err) {
          clearTimeout(timer);
          finish(false, String(err));
        }
      }, 3000);
    });
  }

  // The browser UI (it has the privileged preload) never leaves its own page: web links go to tabs
  const appPage = (u) => { try { const x = new URL(u); return x.protocol + x.host + x.pathname; } catch { return ''; } };
  state.mainWindow.webContents.on('will-navigate', (navEvent, targetUrl) => {
    if (appPage(targetUrl) !== appPage(state.mainWindow.webContents.getURL())) navEvent.preventDefault();
  });
  state.mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (/^https?:\/\//.test(targetUrl)) state.mainWindow?.webContents.send('webview-open-tab', { url: targetUrl });
    return { action: 'deny' };
  });

  state.mainWindow.on('closed', () => {
    state.mainWindow = null;
  });

}

handleUi('set_window_title', (event, title) => {
  if (state.mainWindow && !state.mainWindow.isDestroyed()) {
    state.mainWindow.setTitle(title ? `${title} - Freedom Browser` : 'Freedom Browser');
  }
});

handleUi('close_app', () => {
  app.quit();
});

// Frameless Window Control Handlers
handleUi('window_minimize', () => {
  if (state.mainWindow && !state.mainWindow.isDestroyed()) {
    state.mainWindow.minimize();
    return true;
  }
  return false;
});

handleUi('window_maximize', () => {
  if (state.mainWindow && !state.mainWindow.isDestroyed()) {
    if (state.mainWindow.isMaximized()) {
      state.mainWindow.unmaximize();
    } else {
      state.mainWindow.maximize();
    }
    return state.mainWindow.isMaximized();
  }
  return false;
});

handleUi('window_close', () => {
  if (state.mainWindow && !state.mainWindow.isDestroyed()) {
    state.mainWindow.close();
    return true;
  }
  return false;
});

handleUi('window_is_maximized', () => {
  return state.mainWindow && !state.mainWindow.isDestroyed() ? state.mainWindow.isMaximized() : false;
});

// Fullscreen Window Management IPC Handlers
handleUi('window_fullscreen_toggle', () => {
  if (state.mainWindow && !state.mainWindow.isDestroyed()) {
    const next = !state.mainWindow.isFullScreen();
    state.mainWindow.setFullScreen(next);
    return next;
  }
  return false;
});

handleUi('window_fullscreen_set', (event, flag) => {
  if (state.mainWindow && !state.mainWindow.isDestroyed()) {
    state.mainWindow.setFullScreen(Boolean(flag));
    return state.mainWindow.isFullScreen();
  }
  return false;
});

handleUi('window_is_fullscreen', () => {
  return state.mainWindow && !state.mainWindow.isDestroyed() ? state.mainWindow.isFullScreen() : false;
});

handleUi('force_close_app', async () => {
  if (!(await closePopupWindows())) return;
  state.isForceQuitting = true;
  if (state.mainWindow && !state.mainWindow.isDestroyed()) {
    state.mainWindow.close();
  } else {
    app.quit();
  }
});

module.exports = { createWindow };
