// Freedom Browser - settings the main process needs, as last sent by the UI.
const netPrivacy = require('./net-privacy.cjs');
const { initialStorageConfig } = require('./storage-config.cjs');

// Privacy settings mirrored from the renderer (Settings → Privacy). Defaults match src/settings/defaults.ts.
// HTTPS-only, secure DNS and spell check are also kept in storage-config.json, so they are in force
// for the tabs restored at startup, before the UI has sent its settings.
const privacyState = {
  doNotTrack: true,
  blockThirdPartyCookies: true,
  popupsBlocked: true,
  adBlockEnabled: true,
  checkForUpdates: true,
  httpsOnly: initialStorageConfig.httpsOnly === true,
  spellcheck: initialStorageConfig.spellcheck !== false,
  secureDns: netPrivacy.SECURE_DNS_CHOICES.includes(initialStorageConfig.secureDns) ? initialStorageConfig.secureDns : 'off',
  secureDnsCustomUrl: typeof initialStorageConfig.secureDnsCustomUrl === 'string' ? initialStorageConfig.secureDnsCustomUrl : '',
  // Not privacy, but mirrored the same way (Settings → Main / Performance)
  clearBrowsingDataOnExit: initialStorageConfig.clearBrowsingDataOnExit === true,
  askWhereToSaveDownloads: initialStorageConfig.askWhereToSaveDownloads === true,
  backgroundTabThrottling: initialStorageConfig.backgroundTabThrottling !== false,
  smoothScrolling: initialStorageConfig.smoothScrolling !== false,
  // Kept in storage-config.json too: tabs restored at startup are protected before the UI sends its settings
  fingerprintProtection: initialStorageConfig.fingerprintProtection !== false,
};
const PERSISTED_PRIVACY_KEYS = [
  'blockThirdPartyCookies', 'httpsOnly', 'spellcheck', 'secureDns', 'secureDnsCustomUrl',
  'clearBrowsingDataOnExit', 'askWhereToSaveDownloads', 'backgroundTabThrottling', 'smoothScrolling', 'fingerprintProtection',
];
const MIRRORED_FLAGS = [
  'doNotTrack', 'blockThirdPartyCookies', 'popupsBlocked', 'adBlockEnabled', 'checkForUpdates', 'httpsOnly', 'spellcheck',
  'clearBrowsingDataOnExit', 'askWhereToSaveDownloads', 'backgroundTabThrottling', 'smoothScrolling', 'fingerprintProtection',
];

module.exports = { privacyState, PERSISTED_PRIVACY_KEYS, MIRRORED_FLAGS };
