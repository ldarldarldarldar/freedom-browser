// Freedom Browser - sites that ask for a login in the browser itself (HTTP authentication: routers, work panels)
// and proxies that do. The dialog is drawn by the UI (src/components/HttpAuthDialog.tsx). Nothing is stored:
// Chromium keeps the login in memory until the browser closes.
const { app } = require('electron');
const { isPageContents, popupPages } = require('./contents.cjs');
const { state, handleUi } = require('./context.cjs');

const RETRY_WINDOW_MS = 60000;
const pending = new Map(); // request id -> { key, contentsId, callbacks }
const answered = new Map(); // key -> time: asked again soon after an answer means it was wrong
const loading = new Map(); // webContents id -> host of the page being opened
let nextRequestId = 0;

const hostOf = (url) => { try { return new URL(url).hostname.replace(/^\[|\]$/g, ''); } catch { return ''; } };
const send = (channel, payload) => {
  if (state.mainWindow && !state.mainWindow.isDestroyed()) state.mainWindow.webContents.send(channel, payload);
};

function finish(requestId, login) {
  const request = pending.get(requestId);
  if (!request) return;
  pending.delete(requestId);
  if (login) answered.set(request.key, Date.now());
  else answered.delete(request.key);
  for (const callback of request.callbacks) {
    try { if (login) callback(login.username, login.password); else callback(); } catch {}
  }
  send('http-auth-done', { requestId });
}
function dropRequests(contentsId) {
  for (const [requestId, request] of [...pending]) if (request.contentsId === contentsId) finish(requestId, null);
}

app.on('web-contents-created', (event, contents) => {
  const id = contents.id;
  contents.on('did-start-navigation', (details) => {
    if (!details.isMainFrame || details.isSameDocument || !isPageContents(contents)) return;
    dropRequests(id);
    loading.set(id, hostOf(details.url));
  });
  contents.on('did-redirect-navigation', (details) => { if (details.isMainFrame) loading.set(id, hostOf(details.url)); });
  contents.on('did-stop-loading', () => { dropRequests(id); loading.delete(id); });
  contents.once('destroyed', () => { dropRequests(id); loading.delete(id); });
});

app.on('login', (event, contents, details, authInfo, callback) => {
  if (!contents || contents.isDestroyed() || !isPageContents(contents)) return;
  event.preventDefault();
  const host = authInfo.host;
  // An image or frame of another site must not ask for a password on this one
  const own = [loading.get(contents.id), hostOf(contents.getURL())].includes(host.replace(/^\[|\]$/g, ''));
  if (!state.mainWindow || state.mainWindow.isDestroyed() || (!authInfo.isProxy && !own)) return callback();

  const key = [contents.id, authInfo.isProxy, host, authInfo.port, authInfo.realm].join('|');
  const same = [...pending.values()].find((request) => request.key === key);
  if (same) return void same.callbacks.push(callback);
  const requestId = ++nextRequestId;
  pending.set(requestId, { key, contentsId: contents.id, callbacks: [callback] });
  const inPopup = popupPages.has(contents);
  send('http-auth-request', {
    requestId,
    webContentsId: inPopup ? null : contents.id,
    host: (authInfo.port === 443 || authInfo.port === 80) ? host : `${host}:${authInfo.port}`,
    isProxy: Boolean(authInfo.isProxy),
    secure: !authInfo.isProxy && /^https:/i.test(details.url),
    retry: Date.now() - (answered.get(key) ?? -Infinity) < RETRY_WINDOW_MS,
  });
  if (inPopup) state.mainWindow.focus();
});

handleUi('http_auth_answer', (event, requestId, login) => {
  const valid = login && typeof login.username === 'string' && typeof login.password === 'string';
  finish(Number(requestId), valid ? login : null);
  return true;
});
