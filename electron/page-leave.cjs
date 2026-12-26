// Freedom Browser - "Leave this page?": pages that report unsaved changes (beforeunload).
// Electron shows no dialog for them: such a page silently refused links, Back and Reload, and closing its tab
// lost the text without a word. Two ways in:
//  - the UI asks before it closes or navigates a tab (page_leave_check), then allows it (page_leave_allow);
//  - a navigation started by the page, its context menu or Back is let through beforeunload and its request is held
//    until the user answers. Staying stops the navigation, so the page and its text are untouched.
const { dialog, webContents } = require('electron');
const { isPageContents, popupPages, tabContents } = require('./contents.cjs');
const { state, handleUi, withTimeout } = require('./context.cjs');

const PROBE_TIMEOUT_MS = 800;
const FLAG_TTL_MS = 5000;

const asking = new Map(); // webContents id -> time beforeunload was answered for a navigation nobody confirmed yet
const allowed = new Map(); // webContents id -> time the user agreed to leave
const held = new Map(); // request id -> { contentsId, finish(leave) }
let nextRequestId = 0;

const fresh = (map, id) => Date.now() - (map.get(id) ?? -Infinity) < FLAG_TTL_MS;

// Would the page ask? Runs its beforeunload handlers without unloading anything. Like Chromium, only pages
// the user has clicked or typed in may ask.
const PROBE = `(() => {
  if (!navigator.userActivation?.hasBeenActive) return false;
  const event = document.createEvent('BeforeUnloadEvent');
  event.initEvent('beforeunload', false, true);
  window.dispatchEvent(event);
  return event.defaultPrevented || Boolean(event.returnValue);
})()`;

async function wouldAsk(contents) {
  if (!contents || contents.isDestroyed() || contents.isCrashed()) return false;
  const frames = contents.mainFrame.framesInSubtree;
  const answers = await Promise.all(frames.map((frame) => withTimeout(frame.executeJavaScript(PROBE).catch(() => false), PROBE_TIMEOUT_MS)));
  return answers.some((answer) => answer === true);
}

const POPUP_STRINGS = {
  en: { message: 'Leave this page?', closeMessage: 'Close this window?', detail: 'Changes you made may not be saved.', leave: 'Leave', close: 'Close', stay: 'Stay' },
  ru: { message: 'Покинуть страницу?', closeMessage: 'Закрыть окно?', detail: 'Внесённые изменения могут не сохраниться.', leave: 'Покинуть', close: 'Закрыть', stay: 'Остаться' },
};

/** Native question for pages without browser UI around them. Resolves to true when the user agrees to lose the changes. */
async function askNatively(closing, win) {
  const text = POPUP_STRINGS[state.language] || POPUP_STRINGS.en;
  const options = { type: 'question', message: closing ? text.closeMessage : text.message, detail: text.detail, buttons: [closing ? text.close : text.leave, text.stay], defaultId: 1, cancelId: 1, noLink: true };
  const { response } = await (win && !win.isDestroyed() ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
  return response === 0;
}

/** A pop-up window is being closed: true when its page has nothing to lose or the user agrees */
async function mayClosePopup(contents, win) {
  return !(await wouldAsk(contents)) || askNatively(true, win);
}

function ask(contents, finish) {
  for (const entry of [...held.values()]) if (entry.contentsId === contents.id) entry.finish(false);
  // Pop-up windows have no browser UI of their own
  if (popupPages.has(contents) || !state.mainWindow || state.mainWindow.isDestroyed()) {
    askNatively(false).then(finish, () => finish(false));
    return;
  }
  const requestId = ++nextRequestId;
  const contentsId = contents.id;
  held.set(requestId, {
    contentsId,
    finish: (leave) => {
      if (!held.delete(requestId)) return;
      if (state.mainWindow && !state.mainWindow.isDestroyed()) state.mainWindow.webContents.send('page-leave-done', { requestId });
      finish(leave);
    },
  });
  state.mainWindow.webContents.send('page-leave-request', { requestId, webContentsId: contentsId });
}

function watchPage(contents) {
  const id = contents.id;
  contents.on('will-prevent-unload', (event) => {
    event.preventDefault(); // = let it unload; the question is asked while the request is held
    if (fresh(allowed, id)) allowed.delete(id);
    else asking.set(id, Date.now());
  });
  // Local files and document views make no web request that could be held
  contents.on('will-navigate', (event) => {
    if (!fresh(asking, id) || /^https?:/i.test(event.url)) return;
    asking.delete(id);
    event.preventDefault();
    const { url } = event;
    ask(contents, (leave) => {
      if (!leave || contents.isDestroyed()) return;
      allowed.set(id, Date.now());
      contents.loadURL(url).catch(() => {});
    });
  });
  contents.on('did-navigate', () => { asking.delete(id); allowed.delete(id); });
  contents.once('destroyed', () => {
    asking.delete(id);
    allowed.delete(id);
    for (const entry of [...held.values()]) if (entry.contentsId === id) entry.finish(false);
  });
}

/** webRequest.onBeforeRequest: true when the request waits for the user's answer, then proceed() or cancel() is called */
function holdRequest(details, proceed, cancel) {
  if (details.resourceType !== 'mainFrame' || !fresh(asking, details.webContentsId)) return false;
  asking.delete(details.webContentsId);
  const contents = webContents.fromId(details.webContentsId);
  if (!contents || contents.isDestroyed() || !isPageContents(contents)) return false;
  ask(contents, (leave) => {
    if (leave) return proceed();
    // stop() first: a cancelled request alone would replace the page with an error page
    if (!contents.isDestroyed()) contents.stop();
    setTimeout(cancel, 50);
  });
  return true;
}

const idList = (ids) => (Array.isArray(ids) ? ids.slice(0, 1000) : []);

// Which of these tabs would ask before closing
handleUi('page_leave_check', async (event, ids) => {
  const answers = await Promise.all(idList(ids).map(async (id) => ((await wouldAsk(tabContents(id))) ? Number(id) : null)));
  return answers.filter((id) => id !== null);
});
// The user agreed: the next navigation of these tabs is not asked about again
handleUi('page_leave_allow', (event, ids) => {
  for (const id of idList(ids)) if (tabContents(id)) allowed.set(Number(id), Date.now());
  return true;
});
handleUi('page_leave_answer', (event, requestId, leave) => {
  held.get(Number(requestId))?.finish(leave === true);
  return true;
});

module.exports = { holdRequest, mayClosePopup, watchPage };
