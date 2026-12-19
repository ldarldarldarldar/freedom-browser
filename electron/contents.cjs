// Freedom Browser - questions about a webContents: is it a tab, a pop-up page, what may it open.
const { webContents } = require('electron');

const lastInputAt = new WeakMap(); // webContents -> time of the last click or key press in it

// Pages may only open web URLs in new tabs; file:// only from local files (never internal or script URLs)
function isWebTabUrl(targetUrl, opener) {
  try {
    const { protocol } = new URL(targetUrl);
    if (protocol === 'http:' || protocol === 'https:') return true;
    if (protocol === 'file:') return (opener?.getURL() || '').startsWith('file:');
  } catch {}
  return false;
}

// Pages of site pop-up windows: they get the same protection as tabs (fingerprinting, ad blocking)
const popupPages = new WeakSet();
const isPageContents = (contents) => contents.getType() === 'webview' || popupPages.has(contents);

const isWebviewId = (id) => {
  const wc = webContents.fromId(Number(id));
  return Boolean(wc && !wc.isDestroyed() && wc.getType() === 'webview');
};

function tabContents(webContentsId) {
  if (!isWebviewId(webContentsId)) return null;
  const wc = webContents.fromId(Number(webContentsId));
  return wc && !wc.isDestroyed() ? wc : null;
}

module.exports = { lastInputAt, popupPages, isPageContents, isWebTabUrl, isWebviewId, tabContents };
