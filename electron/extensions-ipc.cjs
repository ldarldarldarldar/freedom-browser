// Freedom Browser - Chrome extensions: install dialogs and the toolbar popup (loading: extensions.cjs).
const { BrowserWindow, dialog, session } = require('electron');
const fs = require('fs');
const path = require('path');
const { state, handleUi } = require('./context.cjs');
const { routeNewWindows } = require('./popups.cjs');

const withExtensions = (fn) => async (...args) => {
  if (!state.extensionManager) throw new Error('Extensions are not ready yet');
  return fn(...args);
};

// Shown before any extension is installed: what it asks for, in a dialog the UI cannot answer
async function confirmExtensionInstall({ name, version, permissions, sites, source }) {
  const ru = state.language === 'ru';
  const allSites = sites.some((p) => p === '<all_urls>' || p === '*://*/*' || p === 'http://*/*' || p === 'https://*/*');
  const lines = [
    ru ? `Источник: ${source}` : `Source: ${source}`,
    allSites
      ? (ru ? 'Сможет читать и изменять данные на ВСЕХ сайтах.' : 'Can read and change your data on ALL websites.')
      : sites.length ? `${ru ? 'Сайты' : 'Sites'}: ${sites.slice(0, 12).join(', ')}` : '',
    permissions.length ? `${ru ? 'Разрешения' : 'Permissions'}: ${permissions.join(', ')}` : '',
  ].filter(Boolean);
  const { response } = await dialog.showMessageBox(state.mainWindow, {
    type: 'warning',
    title: 'Freedom Browser',
    message: ru ? `Установить расширение «${name}» ${version || ''}?` : `Install extension "${name}" ${version || ''}?`,
    detail: lines.join('\n'),
    buttons: [ru ? 'Отмена' : 'Cancel', ru ? 'Установить' : 'Install'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  if (response !== 1) throw new Error(ru ? 'Установка отменена' : 'Installation cancelled');
}

handleUi('extensions_list', withExtensions(() => state.extensionManager.list()));
handleUi('extensions_install_folder', withExtensions(async () => {
  const res = await dialog.showOpenDialog(state.mainWindow, { properties: ['openDirectory'], title: 'Select unpacked extension folder (with manifest.json)' });
  if (res.canceled || !res.filePaths[0]) return null;
  return state.extensionManager.installFromDir(res.filePaths[0]);
}));
handleUi('extensions_install_file', withExtensions(async () => {
  const res = await dialog.showOpenDialog(state.mainWindow, {
    properties: ['openFile'],
    title: 'Select extension package',
    filters: [{ name: 'Chrome extension', extensions: ['crx', 'zip'] }],
  });
  if (res.canceled || !res.filePaths[0]) return null;
  return state.extensionManager.installFromArchive(fs.readFileSync(res.filePaths[0]), path.parse(res.filePaths[0]).name);
}));
handleUi('extensions_install_store', withExtensions((event, idOrUrl) => state.extensionManager.installFromWebStore(idOrUrl)));
handleUi('extensions_set_enabled', withExtensions((event, folder, enabled) => state.extensionManager.setEnabled(folder, Boolean(enabled))));
handleUi('extensions_remove', withExtensions((event, folder) => state.extensionManager.remove(folder)));

// Extension popup (action.default_popup) in a small window; options page in a normal tab
let extensionPopup = null;
handleUi('extensions_open', withExtensions((event, folder, kind, anchor) => {
  const ext = state.extensionManager.list().find((e) => e.folder === folder);
  if (!ext) return false;
  const url = state.extensionManager.pageUrl(folder, kind === 'options' ? ext.options : ext.popup);
  if (!url) return false;
  if (kind === 'options') {
    state.mainWindow?.webContents.send('webview-new-window', { url });
    return true;
  }
  if (extensionPopup && !extensionPopup.isDestroyed()) extensionPopup.close();
  const bounds = state.mainWindow.getBounds();
  const width = 380;
  const x = Math.round(bounds.x + Math.min(Math.max((anchor?.x ?? bounds.width) - width, 8), bounds.width - width - 8));
  const y = Math.round(bounds.y + (anchor?.y ?? 80));
  extensionPopup = new BrowserWindow({
    parent: state.mainWindow,
    x,
    y,
    width,
    height: 560,
    frame: false,
    resizable: true,
    show: false,
    backgroundColor: '#16191c',
    webPreferences: { session: session.defaultSession, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  routeNewWindows(extensionPopup.webContents);
  extensionPopup.loadURL(url);
  extensionPopup.once('ready-to-show', () => extensionPopup?.show());
  extensionPopup.on('blur', () => extensionPopup && !extensionPopup.isDestroyed() && extensionPopup.close());
  return true;
}));

module.exports = { confirmExtensionInstall };
