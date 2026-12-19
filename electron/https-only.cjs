// Freedom Browser - HTTPS-only mode.
const { handleUi } = require('./context.cjs');
const { isWebviewId } = require('./contents.cjs');
const netPrivacy = require('./net-privacy.cjs');
const { privacyState } = require('./privacy-state.cjs');

// Top-level http:// navigations are redirected to https:// (electron/net-privacy.cjs decides which).
// When the https page then fails, the tab asks https_only_info and offers the http page instead.
const allowedHttpHosts = new Set(); // hosts the user opened over http anyway, until the browser closes
const httpsUpgrades = new Map(); // webContentsId -> { host, httpUrl, at }
const HTTPS_UPGRADE_TTL_MS = 5 * 60 * 1000;

function httpsOnlyRedirect(details) {
  if (!privacyState.httpsOnly || details.resourceType !== 'mainFrame' || details.method !== 'GET') return null;
  const wc = details.webContents;
  if (!wc || wc.isDestroyed() || wc.getType() !== 'webview') return null;
  const target = netPrivacy.httpsUpgradeTarget(details.url, allowedHttpHosts);
  if (!target) return null;
  if (!httpsUpgrades.has(wc.id)) wc.once('destroyed', () => httpsUpgrades.delete(wc.id));
  httpsUpgrades.set(wc.id, { host: new URL(target).hostname, httpUrl: details.url, at: Date.now() });
  return { redirectURL: target };
}

function upgradeFor(webContentsId, pageUrl) {
  const entry = httpsUpgrades.get(webContentsId);
  if (!entry || Date.now() - entry.at > HTTPS_UPGRADE_TTL_MS) return null;
  try {
    const u = new URL(pageUrl);
    if (u.protocol !== 'https:' || u.hostname !== entry.host) return null;
  } catch {
    return null;
  }
  return entry;
}

// The http address this failed https page was upgraded from, or null when the browser did not upgrade it
handleUi('https_only_info', (event, webContentsId, pageUrl) => {
  if (!isWebviewId(webContentsId)) return null;
  const entry = upgradeFor(Number(webContentsId), pageUrl);
  return entry ? { httpUrl: entry.httpUrl, host: entry.host } : null;
});

// "Open the http site": no more upgrades for this host until the browser closes
handleUi('https_only_allow', (event, webContentsId, pageUrl) => {
  if (!isWebviewId(webContentsId)) return null;
  const entry = upgradeFor(Number(webContentsId), pageUrl);
  if (!entry) return null;
  allowedHttpHosts.add(entry.host);
  httpsUpgrades.delete(Number(webContentsId));
  return entry.httpUrl;
});

module.exports = { allowedHttpHosts, httpsOnlyRedirect };
