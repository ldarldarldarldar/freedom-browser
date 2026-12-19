// Freedom Browser - storage-config.json and the profile folder.
// Loaded first: the profile path must be set before anything else asks Chromium for it.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

// User Data Storage Path & System Configuration
// Separates application binaries (e.g. Program Files\Freedom Browser) from user data (profiles, history, bookmarks, cookies).
// Defaults to user-writable %APPDATA%\Freedom Browser\User Data on Windows or ~/.config/freedom-browser/User Data on Linux.
const storageConfigFile = path.join(app.getPath('appData'), 'Freedom Browser', 'storage-config.json');
const defaultUserDataDir = path.join(app.getPath('appData'), 'Freedom Browser', 'User Data');
let activeUserDataDir = defaultUserDataDir;

function readStorageConfig() {
  try {
    if (fs.existsSync(storageConfigFile)) {
      const raw = fs.readFileSync(storageConfigFile, 'utf8');
      return JSON.parse(raw) || {};
    }
  } catch (err) {
    console.warn('Failed to parse storage-config.json:', err);
  }
  return {};
}

function writeStorageConfig(updates) {
  try {
    const configDir = path.dirname(storageConfigFile);
    fs.mkdirSync(configDir, { recursive: true });
    const current = readStorageConfig();
    const next = { ...current, ...updates, updatedAt: Date.now() };
    fs.writeFileSync(storageConfigFile, JSON.stringify(next, null, 2), 'utf8');
    return next;
  } catch (err) {
    console.warn('Failed to write storage-config.json:', err);
    return null;
  }
}

// Files Chromium keeps only for the running instance; never copied to a new profile folder
const PROFILE_RUNTIME_FILES = new Set(['SingletonLock', 'SingletonSocket', 'SingletonCookie', 'DevToolsActivePort', 'lockfile', 'LOCK']);

const initialStorageConfig = readStorageConfig();
if (initialStorageConfig.userDataPath && typeof initialStorageConfig.userDataPath === 'string') {
  activeUserDataDir = initialStorageConfig.userDataPath;
}

// Data folder change (Settings → Telemetry & Logs) is applied here, before Chromium opens the profile,
// so cookies/history databases are copied while nothing has them open
const pendingMove = initialStorageConfig.pendingUserDataPath;
// Another running instance still uses the old profile: leave the move for a start when it is closed
let oldProfileFree = false;
if (pendingMove && typeof pendingMove === 'string') {
  try {
    app.setPath('userData', activeUserDataDir);
    oldProfileFree = app.requestSingleInstanceLock();
    if (oldProfileFree) app.releaseSingleInstanceLock();
  } catch {}
}
if (oldProfileFree) {
  try {
    fs.mkdirSync(pendingMove, { recursive: true });
    if (initialStorageConfig.pendingMigrate && fs.existsSync(activeUserDataDir)) {
      fs.cpSync(activeUserDataDir, pendingMove, {
        recursive: true,
        force: false,
        errorOnExist: false,
        filter: (src) => !PROFILE_RUNTIME_FILES.has(path.basename(src)),
      });
    }
    activeUserDataDir = pendingMove;
    writeStorageConfig({ userDataPath: pendingMove, pendingUserDataPath: null, pendingMigrate: null, lastMoveError: null });
  } catch (err) {
    console.warn('Failed to move user data, keeping the old folder:', err);
    writeStorageConfig({ pendingUserDataPath: null, pendingMigrate: null, lastMoveError: String(err.message || err) });
  }
}

try {
  fs.mkdirSync(activeUserDataDir, { recursive: true });
  app.setPath('userData', activeUserDataDir);
} catch (err) {
  console.warn('Failed to set custom userData path, falling back:', err);
}

module.exports = { defaultUserDataDir, initialStorageConfig, readStorageConfig, writeStorageConfig };
