// Freedom Browser - applies the mirrored settings: secure DNS, spell check, throttling, clearing data.
const { app, session, webContents } = require('electron');
const { state, handleUi } = require('./context.cjs');
const { allowedHttpHosts } = require('./https-only.cjs');
const netPrivacy = require('./net-privacy.cjs');
const { privacyState, PERSISTED_PRIVACY_KEYS, MIRRORED_FLAGS } = require('./privacy-state.cjs');
const { readStorageConfig, writeStorageConfig } = require('./storage-config.cjs');

// Background tabs: Chromium slows their timers and animations unless Settings → Performance turns it off
function applyBackgroundThrottling() {
  for (const wc of webContents.getAllWebContents()) {
    if (wc.getType() === 'webview' && !wc.isDestroyed()) wc.setBackgroundThrottling(privacyState.backgroundTabThrottling);
  }
}

// Settings → Privacy: "Clear all data" and "Clear browsing data on exit". Only the tabs' profile:
// the UI session keeps settings and bookmarks, and extensions keep their own storage.
async function clearBrowsingSessionData() {
  const ses = session.defaultSession;
  const extApi = ses.extensions || ses;
  const extensionOrigins = (extApi.getAllExtensions?.() || []).map((ext) => `chrome-extension://${ext.id}`);
  const results = await Promise.allSettled([
    ses.clearData(extensionOrigins.length ? { excludeOrigins: extensionOrigins } : {}),
    ses.clearCache(),
    ses.clearAuthCache(),
    ses.clearHostResolverCache(),
  ]);
  allowedHttpHosts.clear();
  await ses.cookies.flushStore().catch(() => {});
  const failed = results.filter((r) => r.status === 'rejected');
  for (const r of failed) console.warn('[clear-data]', r.reason?.message || r.reason);
  return failed.length === 0;
}
handleUi('clear_browsing_data', () => clearBrowsingSessionData());

// Chromium writes the UI's localStorage to disk minutes late, so a crash lost changed settings and the
// tabs kept for "open the tabs of the last session". The UI asks for a flush after saving them; at most every 3 s.
const UI_FLUSH_INTERVAL_MS = 3000;
let lastUiFlush = 0;
let uiFlushTimer = null;
handleUi('flush_ui_storage', () => {
  if (uiFlushTimer) return true;
  uiFlushTimer = setTimeout(() => {
    uiFlushTimer = null;
    lastUiFlush = Date.now();
    state.uiSession?.flushStorageData();
  }, Math.max(0, lastUiFlush + UI_FLUSH_INTERVAL_MS - Date.now()));
  return true;
});

let appliedDnsKey = '';
function applySecureDns() {
  if (!app.isReady()) return;
  const options = netPrivacy.secureDnsOptions(privacyState.secureDns, privacyState.secureDnsCustomUrl);
  const key = JSON.stringify(options);
  if (key === appliedDnsKey) return;
  try {
    app.configureHostResolver(options);
    appliedDnsKey = key;
  } catch (err) {
    console.warn('[dns] configureHostResolver failed:', err.message);
  }
}

// Russian and English dictionaries in every tab session (Chromium downloads them on first use)
const SPELLCHECK_LANGUAGES = ['ru', 'en-US'];
function applySpellcheck(ses) {
  try {
    ses.setSpellCheckerEnabled(privacyState.spellcheck);
    if (privacyState.spellcheck && process.platform !== 'darwin') {
      const available = new Set(ses.availableSpellCheckerLanguages || []);
      const langs = SPELLCHECK_LANGUAGES.filter((l) => available.size === 0 || available.has(l));
      if (langs.length) ses.setSpellCheckerLanguages(langs);
    }
  } catch (err) {
    console.warn('[spellcheck]', err.message);
  }
}
function applySpellcheckEverywhere() {
  const sessions = new Set([session.defaultSession]);
  for (const wc of webContents.getAllWebContents()) if (wc.getType() === 'webview') sessions.add(wc.session);
  for (const ses of sessions) applySpellcheck(ses);
}

handleUi('set_privacy_settings', (event, next) => {
  if (next && typeof next === 'object') {
    for (const key of MIRRORED_FLAGS) {
      if (typeof next[key] === 'boolean') privacyState[key] = next[key];
    }
    if (netPrivacy.SECURE_DNS_CHOICES.includes(next.secureDns)) privacyState.secureDns = next.secureDns;
    if (typeof next.secureDnsCustomUrl === 'string') privacyState.secureDnsCustomUrl = next.secureDnsCustomUrl.slice(0, 512);
  }
  state.adBlocker?.setEnabled(privacyState.adBlockEnabled);
  applySecureDns();
  applySpellcheckEverywhere();
  applyBackgroundThrottling();
  // Third-party cookies take effect through a command line switch at the next start; the rest is read at startup
  const stored = readStorageConfig();
  const changed = {};
  for (const key of PERSISTED_PRIVACY_KEYS) if (stored[key] !== privacyState[key]) changed[key] = privacyState[key];
  if (Object.keys(changed).length) writeStorageConfig(changed);
  return { ...privacyState };
});

module.exports = { applySecureDns, applySpellcheck, clearBrowsingSessionData };
