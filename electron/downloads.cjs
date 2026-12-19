// Freedom Browser - downloads: approval, safe names, speed limit, progress for the downloads panel.
const { app, dialog, net, session, shell } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { state, handleUi, hostWindowOf } = require('./context.cjs');
const { lastInputAt } = require('./contents.cjs');
const { docxViewer } = require('./documents.cjs');
const downloadNames = require('./download-names.cjs');
const { originOf } = require('./permissions.cjs');
const { privacyState } = require('./privacy-state.cjs');

// ---- Download safety ----
const DANGEROUS_EXTENSIONS = new Set([
  'exe', 'msi', 'msix', 'appx', 'bat', 'cmd', 'com', 'scr', 'pif', 'cpl', 'msc', 'lnk', 'url', 'reg', 'hta', 'ps1', 'psm1',
  'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'jar', 'dll', 'iso', 'img', 'vhd', 'vhdx',
  'sh', 'bash', 'zsh', 'fish', 'run', 'bin', 'desktop', 'appimage', 'deb', 'rpm', 'flatpak', 'snap', 'py', 'pl', 'rb',
  'dmg', 'pkg', 'app', 'command',
]);
const isDangerousFile = (name) => DANGEROUS_EXTENSIONS.has(path.extname(String(name)).slice(1).toLowerCase());
const USER_DOWNLOAD_WINDOW_MS = 10000;
const browserDownloads = new Set(); // files saved by this browser during this run
const refusedAutoDownloadSites = new Set();

const isUserTriggered = (contents) => Boolean(contents) && Date.now() - (lastInputAt.get(contents) || 0) < USER_DOWNLOAD_WINDOW_MS;
const downloadNeedsApproval = (contents, filename) => isDangerousFile(filename) || !isUserTriggered(contents);

// Resolves true when the download may proceed. Asks for executable types and for downloads the user did not trigger.
async function approveDownload(contents, filename, downloadUrl) {
  const dangerous = isDangerousFile(filename);
  const site = contents && !contents.isDestroyed() ? originOf(contents.getURL()) : '';
  const userTriggered = isUserTriggered(contents);
  if (!dangerous && userTriggered) return true;
  if (!userTriggered && site && refusedAutoDownloadSites.has(site)) return false;
  const ru = state.language === 'ru';
  const from = site || originOf(downloadUrl) || downloadUrl;
  const message = ru ? `Скачать файл «${filename}»?` : `Download "${filename}"?`;
  const detail = [
    ru ? `Источник: ${from}` : `From: ${from}`,
    dangerous && (ru ? 'Этот тип файла может запускать программы и навредить компьютеру.' : 'This type of file can run programs and harm your computer.'),
    !userTriggered && (ru ? 'Загрузка началась без вашего действия.' : 'This download started without any action from you.'),
  ].filter(Boolean).join('\n');
  const win = hostWindowOf(contents);
  const options = { type: 'warning', title: 'Freedom Browser', message, detail, buttons: [ru ? 'Отмена' : 'Cancel', ru ? 'Скачать' : 'Download'], defaultId: 0, cancelId: 0, noLink: true };
  const { response } = await (win && !win.isDestroyed() ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
  if (response !== 1 && !userTriggered && site) refusedAutoDownloadSites.add(site);
  return response === 1;
}

// Files fetched by the throttled downloader do not pass through Chromium's download code: mark them as
// coming from the internet ourselves, so Windows SmartScreen still checks them
function markFromInternet(filePath, sourceUrl, referrer) {
  if (process.platform !== 'win32') return;
  const lines = ['[ZoneTransfer]', 'ZoneId=3'];
  if (/^https?:/i.test(referrer || '')) lines.push(`ReferrerUrl=${referrer}`);
  if (/^https?:/i.test(sourceUrl || '')) lines.push(`HostUrl=${sourceUrl}`);
  fs.writeFile(`${filePath}:Zone.Identifier`, `${lines.join('\r\n')}\r\n`, () => {});
}
const activeDownloads = new Map();
let activeDownloadsLocation = '';

// ---- Download speed limit (Settings → Main → Download speed limit) ----
// Chromium keeps reading the network while a DownloadItem is paused, so pausing cannot cap
// bandwidth. With a limit set, downloads are fetched by the main process instead (net.request
// on the same session, with its cookies) and piped through a shared token bucket. The stream
// is only read when there is credit, so TCP backpressure slows the server down for real.
let downloadSpeedLimitBps = 0; // 0 = unlimited (native Chromium downloads)
const limiter = { tokens: 0, last: Date.now() };

function takeDownloadCredit(bytes) {
  // Returns ms to wait before `bytes` may be written under the shared limit
  const now = Date.now();
  limiter.tokens = Math.min(limiter.tokens + (downloadSpeedLimitBps * (now - limiter.last)) / 1000, downloadSpeedLimitBps * 0.25);
  limiter.last = now;
  limiter.tokens -= bytes;
  return limiter.tokens >= 0 ? 0 : Math.ceil((-limiter.tokens / downloadSpeedLimitBps) * 1000);
}

function startThrottledDownload({ url, ses, savePath, downloadId, referrer, isPrivate, onEnd }) {
  const startTime = Date.now();
  let received = 0;
  let total = 0;
  let finished = false;
  let lastProgress = 0;
  const send = (channel, extra) => {
    if (state.mainWindow && !state.mainWindow.isDestroyed()) {
      state.mainWindow.webContents.send(channel, {
        id: downloadId,
        filename: path.basename(savePath),
        url,
        filepath: savePath,
        isPrivate,
        receivedBytes: received,
        totalBytes: total || received,
        startTime,
        speedBps: Math.round(received / Math.max((Date.now() - startTime) / 1000, 0.001)),
        ...extra,
      });
    }
  };
  const out = fs.createWriteStream(savePath);
  const request = net.request({ url, session: ses, useSessionCookies: true, redirect: 'follow' });
  if (referrer) request.setHeader('Referer', referrer);

  const finish = (state) => {
    if (finished) return;
    finished = true;
    activeDownloads.delete(downloadId);
    out.end(() => {
      if (state !== 'completed') fs.rm(savePath, { force: true }, () => onEnd?.());
      else {
        onEnd?.();
        browserDownloads.add(savePath);
        markFromInternet(savePath, url, referrer);
      }
      send('download-completed', { state, speedBps: 0, totalBytes: state === 'completed' ? received : total || received });
    });
  };

  // Same surface the IPC handlers use for native DownloadItems
  activeDownloads.set(downloadId, {
    cancel: () => { try { request.abort(); } catch {} finish('cancelled'); },
    getReceivedBytes: () => received,
    isDestroyed: () => finished,
  });

  send('download-start', { state: 'progressing', receivedBytes: 0, speedBps: 0 });

  request.on('response', (response) => {
    if (response.statusCode >= 400) {
      finish('interrupted');
      return;
    }
    total = Number(response.headers['content-length']) || 0;
    response.on('data', (chunk) => {
      if (finished) return;
      received += chunk.length;
      const wait = downloadSpeedLimitBps > 0 ? takeDownloadCredit(chunk.length) : 0;
      const canContinue = out.write(chunk);
      if (wait > 0 || !canContinue) {
        response.pause();
        const resume = () => setTimeout(() => !finished && response.resume(), wait);
        if (canContinue) resume(); else out.once('drain', resume);
      }
      if (Date.now() - lastProgress > 400) {
        lastProgress = Date.now();
        send('download-progress', { state: 'progressing' });
      }
    });
    response.on('end', () => finish(total && received < total ? 'interrupted' : 'completed'));
    response.on('error', () => finish('interrupted'));
    response.on('aborted', () => finish('cancelled'));
  });
  request.on('error', () => finish('interrupted'));
  request.end();
}

handleUi('set_download_speed_limit', (event, kbps) => {
  const value = Number(kbps);
  downloadSpeedLimitBps = Number.isFinite(value) && value > 0 ? Math.round(value * 1024) : 0;
  limiter.tokens = 0;
  limiter.last = Date.now();
  return downloadSpeedLimitBps;
});
// Paths held by downloads that have not ended yet (including ones waiting for approval as ".pending"),
// so two downloads of the same name started together never get the same file
const reservedDownloadPaths = new Set();

// Safe, non-colliding path in the destination folder, reserved until releaseDownloadPath
function reserveDownloadPath(dir, originalFilename) {
  const target = downloadNames.getUniqueFilePath(dir, originalFilename, { reserved: reservedDownloadPaths });
  reservedDownloadPaths.add(target);
  return target;
}
const releaseDownloadPath = (target) => reservedDownloadPaths.delete(target);

// Settings → Main → "Ask where to save each file": the system save dialog, starting at the usual name.
// Resolves the path to save to, or null when the user cancels.
async function chooseSavePath(contents, suggestedPath) {
  if (!privacyState.askWhereToSaveDownloads) return suggestedPath;
  const ru = state.language === 'ru';
  const win = hostWindowOf(contents);
  const options = {
    title: ru ? 'Сохранить файл' : 'Save File',
    defaultPath: suggestedPath,
    properties: ['createDirectory', 'showOverwriteConfirmation'],
  };
  const { canceled, filePath } = await (win && !win.isDestroyed() ? dialog.showSaveDialog(win, options) : dialog.showSaveDialog(options));
  return canceled || !filePath ? null : filePath;
}

// The chosen folder can be on another disk, where rename fails with EXDEV
function moveFile(from, to, callback) {
  fs.rename(from, to, (err) => {
    if (!err || err.code !== 'EXDEV') return callback(err);
    fs.copyFile(from, to, (copyErr) => (copyErr ? callback(copyErr) : fs.rm(from, { force: true }, () => callback(null))));
  });
}

/** The folder new files go to: the one from Settings, or the system's when that is missing */
function getDownloadsDir() {
  let downloadDir = activeDownloadsLocation;
  if (downloadDir && downloadDir.startsWith('~/')) {
    downloadDir = path.join(os.homedir(), downloadDir.slice(2));
  }
  return downloadDir && fs.existsSync(downloadDir) ? downloadDir : app.getPath('downloads');
}

// Real downloads to disk with true progress & metrics (will-download of the default session)
function handleDownload(event, item, webContents) {
  // A .docx opened in a tab is shown there (electron/docx-viewer.cjs), like PDF
  if (docxViewer.interceptDownload(item, webContents)) return;
  const downloadDir = getDownloadsDir();
  if (!fs.existsSync(downloadDir)) {
    try {
      fs.mkdirSync(downloadDir, { recursive: true });
    } catch (err) {
      console.warn('Failed to create downloads dir:', err);
    }
  }

  const originalFilename = item.getFilename() || 'download';
  // The save dialog (askWhereToSaveDownloads) may still move it
  let finalDownloadPath = reserveDownloadPath(downloadDir, originalFilename);

  const downloadId = 'dl-' + Date.now() + '-' + Math.random().toString(36).substring(2, 8);
  const isPrivate = Boolean(webContents && !webContents.isDestroyed() && webContents.session !== session.defaultSession);
  let shownName = path.basename(finalDownloadPath);
  // Speed limit active: hand plain http(s) downloads to the throttled downloader
  const itemUrl = item.getURL();
  if (downloadSpeedLimitBps > 0 && /^https?:/i.test(itemUrl)) {
    event.preventDefault();
    const ses = webContents?.session || session.defaultSession;
    const referrer = webContents && !webContents.isDestroyed() ? webContents.getURL() : '';
    approveDownload(webContents, shownName, itemUrl)
      .then((approved) => (approved ? chooseSavePath(webContents, finalDownloadPath) : null))
      .then((savePath) => {
        if (savePath) startThrottledDownload({ url: itemUrl, ses, savePath, downloadId, referrer, isPrivate, onEnd: () => releaseDownloadPath(finalDownloadPath) });
        else releaseDownloadPath(finalDownloadPath);
      }, () => releaseDownloadPath(finalDownloadPath));
    return;
  }

  // Until the user answers, data goes to a name that cannot be run; small files may finish before the answer.
  // The save dialog does not pause the download, as in Chrome; the approval question does.
  const needsApproval = downloadNeedsApproval(webContents, shownName);
  const needsDecision = needsApproval || privacyState.askWhereToSaveDownloads;
  const pendingPath = needsDecision ? `${finalDownloadPath}.pending` : finalDownloadPath;
  item.setSavePath(pendingPath);
  if (needsApproval) item.pause();
  activeDownloads.set(downloadId, item);

  const startTime = Date.now();
  const downloadUrl = item.getURL();
  const totalBytes = item.getTotalBytes() || 0;

  let approved = !needsDecision;
  let finished = null; // state from the 'done' event

  const announceStart = () => {
    if (state.mainWindow && !state.mainWindow.isDestroyed()) {
      state.mainWindow.webContents.send('download-start', {
        id: downloadId,
        filename: shownName,
        url: downloadUrl,
        filepath: finalDownloadPath,
        isPrivate,
        totalBytes,
        receivedBytes: 0,
        state: 'progressing',
        startTime,
        speedBps: 0,
      });
    }
  };

  const reportDone = () => {
    activeDownloads.delete(downloadId);
    releaseDownloadPath(finalDownloadPath);
    const isCompleted = finished === 'completed' && fs.existsSync(finalDownloadPath);
    const finalState = isCompleted ? 'completed' : (finished === 'cancelled' ? 'cancelled' : 'interrupted');
    if (isCompleted) browserDownloads.add(finalDownloadPath);
    if (state.mainWindow && !state.mainWindow.isDestroyed()) {
      state.mainWindow.webContents.send('download-completed', {
        id: downloadId,
        filename: shownName,
        url: downloadUrl,
        filepath: finalDownloadPath,
        isPrivate,
        receivedBytes: item.getReceivedBytes(),
        totalBytes: item.getTotalBytes() || item.getReceivedBytes(),
        state: finalState,
        startTime,
        speedBps: 0,
      });
    }
  };

  // Runs once the download has ended and, if it needed approval, the user has allowed it
  const settle = () => {
    if (!approved || finished === null) return;
    if (needsDecision && finished === 'completed') {
      moveFile(pendingPath, finalDownloadPath, (err) => {
        if (err) {
          console.warn('Failed to finish download:', err);
          finished = 'interrupted';
        }
        reportDone();
      });
    } else {
      reportDone();
    }
  };

  if (needsDecision) {
    const refuse = () => {
      activeDownloads.delete(downloadId);
      try { item.cancel(); } catch {}
      fs.rm(pendingPath, { force: true }, () => releaseDownloadPath(finalDownloadPath));
    };
    (needsApproval ? approveDownload(webContents, shownName, downloadUrl) : Promise.resolve(true))
      .then((allowed) => (allowed ? chooseSavePath(webContents, finalDownloadPath) : null))
      .then((chosen) => {
        if (!chosen) return refuse();
        if (chosen !== finalDownloadPath) {
          releaseDownloadPath(finalDownloadPath);
          finalDownloadPath = chosen;
          shownName = path.basename(chosen);
        }
        approved = true;
        announceStart();
        if (item.getState() === 'progressing') item.resume();
        settle();
      }, refuse);
  } else {
    announceStart();
  }

  item.on('updated', (evt, state) => {
    if (approved && state.mainWindow && !state.mainWindow.isDestroyed()) {
      const received = item.getReceivedBytes();
      const total = item.getTotalBytes() || totalBytes;
      const elapsedSec = (Date.now() - startTime) / 1000;
      const speed = elapsedSec > 0 ? Math.round(received / elapsedSec) : 0;

      state.mainWindow.webContents.send('download-progress', {
        id: downloadId,
        filename: path.basename(finalDownloadPath),
        url: downloadUrl,
        filepath: finalDownloadPath,
        isPrivate,
        receivedBytes: received,
        totalBytes: total,
        state: state === 'progressing' ? 'progressing' : 'paused',
        startTime,
        speedBps: speed,
      });
    }
  });

  item.once('done', (evt, state) => {
    finished = state;
    // Ended while the dialog was open and the user refused: refuse() already removed it
    settle();
  });
}

// Downloads IPC: Native cross-platform downloads management
handleUi('open_download_folder', async (event, customFolder) => {
  let target = customFolder || activeDownloadsLocation || app.getPath('downloads');
  if (typeof target !== 'string') target = app.getPath('downloads');
  target = target.trim();
  if (target.startsWith('~/')) target = path.join(os.homedir(), target.slice(2));
  // shell.openPath runs whatever it is given: this channel only ever opens folders
  let isFolder = false;
  try { isFolder = fs.statSync(target).isDirectory(); } catch {}
  if (!isFolder) target = app.getPath('downloads');
  await shell.openPath(target);
  return true;
});

handleUi('open_download_file', async (event, filepath) => {
  if (!filepath || typeof filepath !== 'string') return false;
  if (!fs.existsSync(filepath)) return false;
  // Files of unknown origin (older history entries) and programs are confirmed in a dialog the UI cannot answer
  if (!browserDownloads.has(filepath) || isDangerousFile(filepath)) {
    const ru = state.language === 'ru';
    const options = {
      type: 'warning',
      title: 'Freedom Browser',
      message: ru ? 'Открыть этот файл?' : 'Open this file?',
      detail: `${filepath}${isDangerousFile(filepath) ? `\n\n${ru ? 'Этот тип файла может запускать программы. Открывайте его, только если доверяете источнику.' : 'This type of file can run programs. Open it only if you trust its source.'}` : ''}`,
      buttons: [ru ? 'Отмена' : 'Cancel', ru ? 'Открыть' : 'Open'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    };
    const { response } = await (state.mainWindow && !state.mainWindow.isDestroyed() ? dialog.showMessageBox(state.mainWindow, options) : dialog.showMessageBox(options));
    if (response !== 1) return false;
  }
  await shell.openPath(filepath);
  return true;
});

handleUi('show_item_in_folder', async (event, filepath) => {
  if (!filepath || typeof filepath !== 'string') return false;
  if (!fs.existsSync(filepath)) return false;
  shell.showItemInFolder(filepath);
  return true;
});

handleUi('cancel_download', (event, downloadId) => {
  const item = activeDownloads.get(downloadId);
  if (item && !item.isDestroyed?.()) {
    try {
      item.cancel();
      activeDownloads.delete(downloadId);
      return true;
    } catch (e) {
      console.warn('Failed to cancel download:', e);
    }
  }
  return false;
});

handleUi('verify_download_items', async (event, items) => {
  if (!Array.isArray(items)) return [];
  return items.filter((item) => {
    if (!item) return false;
    if (item.state === 'progressing') return true;
    return item.filepath && typeof item.filepath === 'string' && fs.existsSync(item.filepath);
  });
});

handleUi('get_default_download_dir', () => {
  return app.getPath('downloads');
});

handleUi('set_downloads_dir', (event, dirPath) => {
  if (dirPath && typeof dirPath === 'string') {
    activeDownloadsLocation = dirPath.trim();
  }
  return true;
});

handleUi('choose_download_dir', async () => {
  if (!state.mainWindow || state.mainWindow.isDestroyed()) return null;
  const result = await dialog.showOpenDialog(state.mainWindow, {
    title: state.language === 'ru' ? 'Выберите папку для загрузок' : 'Select Downloads Directory',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
    return null;
  }
  activeDownloadsLocation = result.filePaths[0];
  return activeDownloadsLocation;
});

handleUi('start_download', (event, { url }) => {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return false;
  session.defaultSession.downloadURL(url);
  return true;
});

module.exports = { getDownloadsDir, handleDownload };
