// Freedom Browser - bookmark import and export dialogs (formats: bookmarks-io.cjs).
const { app, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const bookmarksIo = require('./bookmarks-io.cjs');
const { state, handleUi } = require('./context.cjs');

// The UI only ever names a source by the id from the last listing, never by path
let bookmarkSources = new Map();

handleUi('bookmarks_list_sources', () => {
  let sources = [];
  try { sources = bookmarksIo.listBrowserSources(); } catch (err) { console.warn('[bookmarks] sources:', err); }
  bookmarkSources = new Map(sources.map((src) => [src.id, src]));
  return sources.map(({ id, browser, profile, kind }) => ({ id, browser, profile, kind }));
});

const importResult = (tree) => ({ ok: true, tree, counts: bookmarksIo.countTree(tree) });

handleUi('bookmarks_import_source', (event, id) => {
  const source = bookmarkSources.get(String(id));
  if (!source) return { ok: false, error: 'unknown-source' };
  try {
    return importResult(bookmarksIo.readSource(source));
  } catch (err) {
    console.warn('[bookmarks] import:', err);
    return { ok: false, error: String(err?.message || err) };
  }
});

handleUi('bookmarks_import_file', async () => {
  if (!state.mainWindow || state.mainWindow.isDestroyed()) return { ok: false, canceled: true };
  const ru = state.language === 'ru';
  const result = await dialog.showOpenDialog(state.mainWindow, {
    title: ru ? 'Импорт закладок' : 'Import Bookmarks',
    properties: ['openFile'],
    filters: [
      { name: ru ? 'Файл закладок' : 'Bookmarks file', extensions: ['html', 'htm', 'json', 'sqlite'] },
      { name: ru ? 'Все файлы' : 'All Files', extensions: ['*'] },
    ],
  });
  if (result.canceled || !result.filePaths?.length) return { ok: false, canceled: true };
  try {
    return importResult(bookmarksIo.readBookmarkFile(result.filePaths[0]));
  } catch (err) {
    console.warn('[bookmarks] import file:', err);
    return { ok: false, error: String(err?.message || err) };
  }
});

handleUi('bookmarks_export', async (event, data = {}) => {
  const bookmarks = Array.isArray(data.bookmarks) ? data.bookmarks.slice(0, 200000) : [];
  const folders = Array.isArray(data.folders) ? data.folders.slice(0, 50000) : [];
  const clean = {
    bookmarks: bookmarks.filter((b) => b && typeof b.url === 'string').map((b) => ({
      title: String(b.title ?? ''), url: b.url, folderId: String(b.folderId ?? ''), addedAt: Number(b.addedAt) || 0,
      favicon: typeof b.favicon === 'string' && b.favicon.length < 64 * 1024 ? b.favicon : undefined,
    })),
    folders: folders.filter((f) => f && typeof f.id === 'string').map((f) => ({
      id: f.id, name: String(f.name ?? ''), parentId: typeof f.parentId === 'string' ? f.parentId : undefined, createdAt: Number(f.createdAt) || 0,
    })),
    barTitle: typeof data.barTitle === 'string' ? data.barTitle : undefined,
    otherTitle: typeof data.otherTitle === 'string' ? data.otherTitle : undefined,
  };
  if (!state.mainWindow || state.mainWindow.isDestroyed()) return { ok: false, canceled: true };
  const ru = state.language === 'ru';
  const d = new Date();
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const { canceled, filePath } = await dialog.showSaveDialog(state.mainWindow, {
    title: ru ? 'Экспорт закладок' : 'Export Bookmarks',
    defaultPath: path.join(app.getPath('documents'), `bookmarks_${stamp}.html`),
    filters: [{ name: 'HTML', extensions: ['html'] }],
    properties: ['createDirectory', 'showOverwriteConfirmation'],
  });
  if (canceled || !filePath) return { ok: false, canceled: true };
  try {
    await fs.promises.writeFile(filePath, bookmarksIo.buildNetscapeHtml(clean), 'utf8');
    return { ok: true, path: filePath, count: clean.bookmarks.length };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
});
