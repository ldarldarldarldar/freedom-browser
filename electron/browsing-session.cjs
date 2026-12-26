// Freedom Browser - request hooks of the sessions web pages live in.
const { session } = require('electron');
const { state } = require('./context.cjs');
const { holdRequest } = require('./page-leave.cjs');
const { docxViewer } = require('./documents.cjs');
const { serveReader } = require('./reader.cjs');
const { httpsOnlyRedirect } = require('./https-only.cjs');
const { applySpellcheck } = require('./privacy.cjs');
const { privacyState } = require('./privacy-state.cjs');
const { isThirdPartyRequest, siteRules } = require('./site-rules.cjs');
const siteSettingsLib = require('./site-settings.cjs');

const isPlatformWin = process.platform === 'win32';
const isPlatformMac = process.platform === 'darwin';

// Unified authentic Desktop Chrome User-Agent across all web navigation and authentication flows
const chromeMajor = process.versions.chrome.split('.')[0];
const desktopChromeUA = `Mozilla/5.0 (${isPlatformWin
  ? 'Windows NT 10.0; Win64; x64'
  : isPlatformMac
  ? 'Macintosh; Intel Mac OS X 10_15_7'
  : 'X11; Linux x86_64'}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor}.0.0.0 Safari/537.36`;

// Request hooks shared by the default profile and in-memory incognito partitions
const configuredSessions = new WeakSet();
function configureBrowsingSession(ses) {
  if (!ses || configuredSessions.has(ses)) return;
  configuredSessions.add(ses);
  state.permissionManager?.attach(ses);
  applySpellcheck(ses);
  ses.setUserAgent(desktopChromeUA);
  // Guarantee all outgoing HTTP/HTTPS requests advertise desktop Chrome without mobile hints
  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    details.requestHeaders['User-Agent'] = desktopChromeUA;
    details.requestHeaders['Sec-CH-UA-Mobile'] = '?0';
    details.requestHeaders['Sec-CH-UA'] = `"Chromium";v="${chromeMajor}", "Google Chrome";v="${chromeMajor}", "Not:A-Brand";v="99"`;
    details.requestHeaders['Sec-CH-UA-Platform'] = isPlatformWin ? '"Windows"' : isPlatformMac ? '"macOS"' : '"Linux"';
    if (privacyState.doNotTrack) {
      details.requestHeaders['DNT'] = '1';
      details.requestHeaders['Sec-GPC'] = '1';
    }
    if (isThirdPartyRequest(details) || siteRules(ses, details.url).cookies === 'block') {
      delete details.requestHeaders['Cookie'];
    }
    callback({ cancel: false, requestHeaders: details.requestHeaders });
  });

  // Ad & tracker blocking for pages in browser tabs
  state.adBlocker?.serveStubs(ses);
  docxViewer.serve(ses);
  serveReader(ses);
  // One listener per session: HTTPS-only upgrades first, then the ad blocker
  ses.webRequest.onBeforeRequest((details, callback) => {
    const decide = () => {
      let verdict = null;
      try { verdict = httpsOnlyRedirect(details); } catch (err) { console.warn('[https-only]', err.message); }
      if (!verdict) {
        try { verdict = state.adBlocker?.matchRequest(details); } catch {}
      }
      callback(verdict || {});
    };
    // A page with unsaved changes is being left: the request waits for the answer to "Leave this page?"
    if (!holdRequest(details, decide, () => callback({ cancel: true }))) decide();
  });

  // Third-party cookie blocking: drop Set-Cookie on cross-site subresource responses.
  // Site rules: a site with cookies blocked sets none; a site with JavaScript blocked gets a no-script policy.
  ses.webRequest.onHeadersReceived((details, callback) => {
    let headers = details.responseHeaders;
    if (headers) {
      const rules = siteRules(ses, details.url);
      if (isThirdPartyRequest(details) || rules.cookies === 'block') headers = siteSettingsLib.withoutHeader(headers, 'set-cookie');
      if (rules.javascript === 'block' && (details.resourceType === 'mainFrame' || details.resourceType === 'subFrame')) {
        headers = siteSettingsLib.withScriptsBlocked(headers);
      }
    }
    callback({ cancel: false, responseHeaders: headers });
  });
  // Cookies a blocked site writes from its scripts are removed as they appear
  ses.cookies.on('changed', (event, cookie, cause, removed) => {
    if (removed || !state.siteSettings) return;
    const site = siteSettingsLib.siteOfHost(cookie.domain);
    if (site && state.siteSettings.get(ses, site).cookies === 'block') {
      ses.cookies.remove(siteSettingsLib.cookieUrl(cookie), cookie.name).catch(() => {});
    }
  });
  if (ses !== session.defaultSession) {
    // Incognito downloads go through the same download manager (files are kept, like other browsers)
    ses.on('will-download', (...args) => session.defaultSession.emit('will-download', ...args));
  }
}

module.exports = { configureBrowsingSession, desktopChromeUA };
