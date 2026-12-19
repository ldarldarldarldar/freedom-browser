// Freedom Browser - small calls from the UI that belong to no other module.
const { BrowserWindow, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const url = require('url');
const { state, handleUi } = require('./context.cjs');

handleUi('set_language', (event, lang) => {
  state.language = lang === 'ru' ? 'ru' : 'en';
  return true;
});

// Performance mode notification to main process
// Kept for the UI; the mode itself is applied in the renderer (a forced main-process gc gave nothing measurable)
handleUi('set_browser_mode', () => true);

// DevTools
handleUi('open_devtools', () => {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused) {
    focused.webContents.toggleDevTools();
    return true;
  }
  return false;
});

// Native file picker for custom background image (zero telemetry, strictly local)
handleUi('pick_custom_background', async () => {
  if (!state.mainWindow) return null;
  const result = await dialog.showOpenDialog(state.mainWindow, {
    title: 'Select Custom Background Image',
    filters: [
      { name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }
    ],
    properties: ['openFile']
  });

  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }

  const filePath = result.filePaths[0];
  try {
    const fileBuffer = fs.readFileSync(filePath);
    const ext = path.extname(filePath).slice(1).toLowerCase();
    const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
    return `data:${mime};base64,${fileBuffer.toString('base64')}`;
  } catch (e) {
    console.error('Failed to load image:', e);
    return null;
  }
});

handleUi('choose_file_to_open', async () => {
  if (!state.mainWindow || state.mainWindow.isDestroyed()) return null;
  const result = await dialog.showOpenDialog(state.mainWindow, {
    title: 'Open HTML Document',
    properties: ['openFile'],
    filters: [
      { name: 'HTML Documents', extensions: ['html', 'htm', 'xhtml', 'shtml'] },
      { name: 'All Files', extensions: ['*'] }
    ]
  });
  if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
    return null;
  }
  return url.pathToFileURL(result.filePaths[0]).toString();
});
