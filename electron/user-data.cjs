// Freedom Browser - profile folder, startup options and relaunch (Settings).
const { app, dialog, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { state, handleUi, withTimeout } = require('./context.cjs');
const { clearBrowsingSessionData } = require('./privacy.cjs');
const { privacyState } = require('./privacy-state.cjs');
const { clearSessionOnlySites } = require('./site-rules.cjs');
const { validRendererLimit } = require('./startup-switches.cjs');
const { defaultUserDataDir, readStorageConfig, writeStorageConfig } = require('./storage-config.cjs');

// User Data Storage Location (Settings → Telemetry & Logs). The move itself happens on the next start.
function folderSize(dir, depth = 0) {
  let total = 0;
  if (depth > 12) return 0;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    try {
      if (e.isDirectory()) total += folderSize(full, depth + 1);
      else if (e.isFile()) total += fs.statSync(full).size;
    } catch {}
  }
  return total;
}

handleUi('get_user_data_info', () => {
  const config = readStorageConfig();
  const current = app.getPath('userData');
  return {
    path: current,
    defaultPath: defaultUserDataDir,
    isDefault: path.resolve(current) === path.resolve(defaultUserDataDir),
    pendingPath: config.pendingUserDataPath || null,
    lastError: config.lastMoveError || null,
    sizeBytes: folderSize(current),
    cacheBytes: ['Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GPUPersistentCache']
      .reduce((sum, name) => sum + folderSize(path.join(current, name)), 0),
  };
});

// Kept for older renderer builds
handleUi('get_user_data_path', () => app.getPath('userData'));

handleUi('choose_user_data_path', async () => {
  if (!state.mainWindow || state.mainWindow.isDestroyed()) return null;
  const result = await dialog.showOpenDialog(state.mainWindow, {
    title: 'Select Freedom Browser User Data Directory',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
    return null;
  }
  return result.filePaths[0];
});

// Only an empty folder or an existing Freedom profile, never inside the current profile:
// copying a profile into e.g. the home folder would scatter files all over it
function checkDataFolder(targetPath) {
  const target = path.resolve(targetPath);
  const current = path.resolve(app.getPath('userData'));
  if (target === current) return 'same';
  if (target.startsWith(current + path.sep) || current.startsWith(target + path.sep)) return 'nested';
  if (!fs.existsSync(target)) return 'ok';
  if (!fs.statSync(target).isDirectory()) return 'not-dir';
  try { fs.accessSync(target, fs.constants.W_OK); } catch { return 'not-writable'; }
  const entries = fs.readdirSync(target).filter((n) => !n.startsWith('.'));
  if (entries.length === 0 || entries.includes('Local State')) return 'ok';
  return 'not-empty';
}

handleUi('migrate_user_data_path', async (event, { targetPath, migrateExisting, reset }) => {
  try {
    const target = reset ? defaultUserDataDir : targetPath;
    if (!target || typeof target !== 'string' || !path.isAbsolute(target)) {
      return { success: false, error: 'invalid' };
    }
    const check = checkDataFolder(target);
    if (check === 'same') {
      writeStorageConfig({ pendingUserDataPath: null, pendingMigrate: null });
      return { success: true, newPath: target, pending: false };
    }
    if (check !== 'ok') return { success: false, error: check };
    writeStorageConfig({ pendingUserDataPath: path.resolve(target), pendingMigrate: Boolean(migrateExisting), lastMoveError: null });
    return { success: true, newPath: path.resolve(target), pending: true };
  } catch (err) {
    console.error('Failed to schedule user data move:', err);
    return { success: false, error: String(err) };
  }
});

handleUi('cancel_user_data_move', () => {
  writeStorageConfig({ pendingUserDataPath: null, pendingMigrate: null });
  return true;
});

handleUi('open_user_data_folder', () => shell.openPath(app.getPath('userData')));

// Hardware Acceleration IPC Handlers
handleUi('get_hardware_acceleration', () => {
  const config = readStorageConfig();
  return config.hardwareAcceleration !== false;
});

handleUi('set_hardware_acceleration', (event, enabled) => {
  writeStorageConfig({ hardwareAcceleration: Boolean(enabled) });
  return true;
});

// Renderer process limit (null = automatic). Applied at the next start.
handleUi('get_renderer_process_limit', () => validRendererLimit(readStorageConfig().rendererProcessLimit));
handleUi('set_renderer_process_limit', (event, limit) => {
  const value = limit === null ? null : validRendererLimit(Number(limit));
  if (limit !== null && value === null) return false;
  writeStorageConfig({ rendererProcessLimit: value });
  return true;
});

handleUi('relaunch_app', async () => {
  // app.exit skips before-quit: save the UI's storage (the tabs kept for the restart) and clear data here
  state.uiSession?.flushStorageData();
  if (privacyState.clearBrowsingDataOnExit) await withTimeout(clearBrowsingSessionData(), 8000);
  await withTimeout(clearSessionOnlySites(), 8000);
  app.relaunch();
  app.exit(0);
});
