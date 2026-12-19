// Freedom Browser - certificate errors and "proceed anyway".
const { app, webContents } = require('electron');
const { handleUi } = require('./context.cjs');

// Chromium rejects a bad certificate by default; the tab then shows the "connection is not private" page.
// "Proceed anyway" adds an exception for one host and one certificate (fingerprint) in one tab only.
// It lives in memory and goes away when the tab (and with it a private session's tab) is closed.
const certExceptions = new Map(); // webContents id -> Set of `${host}|${fingerprint}`
const lastCertErrors = new Map(); // webContents id -> details of the last main-frame certificate error
const CERT_ERROR_TTL_MS = 30 * 60 * 1000;
const hostOf = (u) => { try { return new URL(u).host.toLowerCase(); } catch { return ''; } };

function forgetCertState(id) {
  certExceptions.delete(id);
  lastCertErrors.delete(id);
}

app.on('certificate-error', (event, contents, requestUrl, error, certificate, callback, isMainFrame) => {
  const host = hostOf(requestUrl);
  const fingerprint = certificate?.fingerprint || '';
  const isTab = Boolean(contents) && !contents.isDestroyed() && contents.getType() === 'webview';
  // Subresources and iframes are always refused, and only web tabs can ever get an exception
  if (!isTab || !isMainFrame || !host || !fingerprint) return callback(false);
  if (certExceptions.get(contents.id)?.has(`${host}|${fingerprint}`)) {
    event.preventDefault();
    return callback(true);
  }
  if (!lastCertErrors.has(contents.id) && !certExceptions.has(contents.id)) {
    contents.once('destroyed', () => forgetCertState(contents.id));
  }
  lastCertErrors.set(contents.id, {
    url: requestUrl,
    host,
    fingerprint,
    error: String(error || ''),
    subjectName: certificate.subjectName || '',
    issuerName: certificate.issuerName || '',
    validStart: certificate.validStart || 0,
    validExpiry: certificate.validExpiry || 0,
    at: Date.now(),
  });
  callback(false);
});

// What the error page shows about the certificate of this tab's last failed load
handleUi('cert_error_info', (event, webContentsId, pageUrl) => {
  const info = lastCertErrors.get(Number(webContentsId));
  if (!info || info.host !== hostOf(pageUrl) || Date.now() - info.at > CERT_ERROR_TTL_MS) return null;
  const { fingerprint, at, ...shown } = info;
  return shown;
});

// "Proceed anyway (unsafe)": trusts exactly the certificate this tab was shown for this host
handleUi('cert_allow', (event, webContentsId, pageUrl) => {
  const id = Number(webContentsId);
  const target = webContents.fromId(id);
  const info = lastCertErrors.get(id);
  if (!target || target.isDestroyed() || target.getType() !== 'webview') return false;
  if (!info || info.host !== hostOf(pageUrl) || Date.now() - info.at > CERT_ERROR_TTL_MS) return false;
  if (!certExceptions.has(id)) certExceptions.set(id, new Set());
  certExceptions.get(id).add(`${info.host}|${info.fingerprint}`);
  return true;
});
