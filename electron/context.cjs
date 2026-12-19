// Freedom Browser - state shared by the main-process modules, and the guarded way to register UI calls.
const { app, BrowserWindow, ipcMain } = require('electron');
const { UI_ORIGIN } = require('./ui-host.cjs');

// A packaged build never loads its UI from a dev server, whatever the environment or arguments say
const isDev = !app.isPackaged && (process.env.NODE_ENV === 'development' || process.argv.includes('--dev'));

// Filled in by main.cjs at startup. Always read through `state`, never copied at load time.
const state = {
  mainWindow: null,
  uiSession: null,
  permissionManager: null,
  adBlocker: null,
  siteSettings: null,
  extensionManager: null,
  isForceQuitting: false,
  startupComplete: false,
  language: 'en',
  pendingOpenUrl: null,
};

// Every privileged channel: only the main frame of the browser UI may call it, so a compromised
// tab renderer cannot use IPC to escape its sandbox
function isTrustedUiSender(event) {
  if (!state.mainWindow || state.mainWindow.isDestroyed() || event.sender !== state.mainWindow.webContents) return false;
  if (event.senderFrame !== event.sender.mainFrame) return false;
  const senderUrl = event.senderFrame.url || '';
  return senderUrl.startsWith(`${UI_ORIGIN}/`) || (isDev && senderUrl.startsWith('http://localhost:3000/'));
}
function handleUi(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedUiSender(event)) throw new Error(`Blocked IPC "${channel}" from an untrusted sender`);
    return handler(event, ...args);
  });
}

function hostWindowOf(contents) {
  try {
    const win = BrowserWindow.fromWebContents(contents);
    if (win) return win;
  } catch {}
  return state.mainWindow;
}

const withTimeout = (promise, ms) => Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(false), ms))]);

module.exports = { isDev, state, handleUi, hostWindowOf, withTimeout };
