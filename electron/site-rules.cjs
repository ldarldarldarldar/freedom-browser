// Freedom Browser - what a page is allowed: ad blocker calls, per-site rules, fingerprint protection.
const { ipcMain, session } = require('electron');
const { state, handleUi } = require('./context.cjs');
const { isPageContents, tabContents } = require('./contents.cjs');
const { shieldScript } = require('./fingerprint-shield.cjs');
const { privacyState } = require('./privacy-state.cjs');
const siteSettingsLib = require('./site-settings.cjs');

// ---- Built-in ad blocker (electron/adblock.cjs), created on app ready ----
// Sync call from electron/webview-preload.cjs at document start: page CSS is inserted, scriptlets returned
ipcMain.on('freedom-adblock-start', (event, pageUrl) => {
  if (!isPageContents(event.sender)) { event.returnValue = null; return; }
  try {
    event.returnValue = state.adBlocker?.pageStart(event.sender, pageUrl) ?? null;
  } catch (err) {
    console.warn('[adblock]', err);
    event.returnValue = null;
  }
});
ipcMain.on('freedom-adblock-dom', (event, pageUrl, dom) => {
  if (!isPageContents(event.sender)) return;
  try { state.adBlocker?.pageDom(event.sender, pageUrl, dom); } catch (err) { console.warn('[adblock]', err); }
});

// Registrable domain for first/third-party checks and site rules (electron/site-settings.cjs)
const { siteOf } = siteSettingsLib;

function isThirdPartyRequest(details) {
  if (!privacyState.blockThirdPartyCookies || details.resourceType === 'mainFrame') return false;
  let topUrl = '';
  try { topUrl = details.webContents ? details.webContents.getURL() : ''; } catch {}
  const topSite = siteOf(topUrl);
  const reqSite = siteOf(details.url);
  return Boolean(topSite && reqSite && topSite !== reqSite);
}

// ---- Settings for one site: cookies, JavaScript, fingerprint protection (electron/site-settings.cjs) ----
const siteRules = (ses, rawUrl) => {
  const site = siteOf(rawUrl);
  return site && state.siteSettings ? state.siteSettings.get(ses, site) : siteSettingsLib.DEFAULTS;
};

async function removeSiteCookies(ses, site) {
  const cookies = await ses.cookies.get({ domain: site }).catch(() => []);
  await Promise.allSettled(cookies.map((c) => ses.cookies.remove(siteSettingsLib.cookieUrl(c), c.name)));
}

/** "Delete when the browser closes": cookies and site data of those sites, at exit and (after a crash) at startup */
async function clearSessionOnlySites() {
  const sites = state.siteSettings?.sessionOnlySites() || [];
  if (!sites.length) return;
  const ses = session.defaultSession;
  await Promise.allSettled(sites.map((site) => removeSiteCookies(ses, site)));
  const origins = sites.flatMap((site) => ['https', 'http'].flatMap((scheme) => [`${scheme}://${site}`, `${scheme}://www.${site}`]));
  await ses.clearData({ dataTypes: ['localStorage', 'indexedDB', 'serviceWorkers', 'cacheStorage', 'fileSystems'], origins }).catch((err) => {
    console.warn('[site-settings] clear data:', err.message);
  });
}

// Lock popover: the rules of the tab's site. null for pages that are not http(s).
handleUi('site_settings_get', (event, webContentsId) => {
  const wc = tabContents(webContentsId);
  const site = wc ? siteOf(wc.getURL()) : '';
  if (!site || !state.siteSettings) return null;
  return { site, rules: state.siteSettings.get(wc.session, site), fingerprintProtection: privacyState.fingerprintProtection };
});

handleUi('site_settings_set', async (event, webContentsId, key, value) => {
  const wc = tabContents(webContentsId);
  const site = wc ? siteOf(wc.getURL()) : '';
  if (!site || !state.siteSettings || !state.siteSettings.set(wc.session, site, key, value)) return null;
  // Blocking cookies also takes the ones the site already has
  if (key === 'cookies' && value === 'block') await removeSiteCookies(wc.session, site);
  return { site, rules: state.siteSettings.get(wc.session, site), fingerprintProtection: privacyState.fingerprintProtection };
});

// Settings → Privacy: saved site rules
handleUi('site_settings_list', () => state.siteSettings?.list() || []);
handleUi('site_settings_remove', (event, site, key) => state.siteSettings?.remove(site, key) || false);

// Sync call from electron/webview-preload.cjs at document start of every http(s) frame: the protection script
// for this page, or null. The seed belongs to the tab's top site, so the frames of one page agree.
// Setting event.returnValue sends the reply at once: it is assigned exactly once
function fingerprintScriptFor(sender, frameUrl, isTop) {
  if (!isPageContents(sender) || !privacyState.fingerprintProtection || !state.siteSettings) return null;
  const topUrl = isTop ? frameUrl : sender.getURL();
  const site = siteOf(topUrl) || siteOf(frameUrl);
  if (!site || state.siteSettings.get(sender.session, site).fingerprinting === 'off') return null;
  return shieldScript(state.siteSettings.seedFor(sender.session, site));
}
ipcMain.on('freedom-fp-config', (event, frameUrl, isTop) => {
  let script = null;
  try {
    script = fingerprintScriptFor(event.sender, frameUrl, isTop);
  } catch (err) {
    console.warn('[fingerprint]', err.message);
  }
  event.returnValue = script;
});

module.exports = { clearSessionOnlySites, isThirdPartyRequest, siteRules };
