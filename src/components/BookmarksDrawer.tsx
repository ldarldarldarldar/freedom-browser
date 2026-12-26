import React, { useState, useEffect } from 'react';
import { Bookmark, BookmarkFolder } from '../browser/types';
import { BookmarkService } from '../services/bookmarkService';
import { useTranslation } from '../i18n';
import { GROUP_COLOR_HEX, TAB_DRAG_TYPE } from '../services/tabGroupService';
import {
  Bookmark as BookmarkIcon,
  X,
  Search,
  Folder,
  FolderPlus,
  Trash2,
  Edit2,
  Globe,
  ExternalLink,
  ChevronRight,
  Plus,
  Upload,
  Download,
  FileText,
  Loader2,
} from 'lucide-react';

interface BookmarksDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigate: (url: string) => void;
  /** Folder to show first (a folder chip on the bookmarks bar) */
  initialFolderId?: string;
  /** Bookmarks or folders changed here: the bookmarks bar re-reads them */
  onChange?: () => void;
  onNotice?: (text: string, tone?: 'ok' | 'error') => void;
  /** A tab dragged from the tab strip and dropped here: bookmark it in the folder shown (returns false if it cannot be) */
  onDropTab?: (tabId: string, folderId: string) => boolean;
}

type BrowserSource = { id: string; browser: string; profile: string; kind: 'chromium' | 'firefox' };

export const BookmarksDrawer: React.FC<BookmarksDrawerProps> = ({
  isOpen,
  onClose,
  onNavigate,
  initialFolderId,
  onChange,
  onNotice,
  onDropTab,
}) => {
  const { t } = useTranslation();
  const [isTabOver, setIsTabOver] = useState(false);
  const bookmarksApi = window.electronAPI?.bookmarks;
  const [showImport, setShowImport] = useState(false);
  const [sources, setSources] = useState<BrowserSource[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [folders, setFolders] = useState<BookmarkFolder[]>([]);
  const [selectedFolderId, setSelectedFolderId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Editing state
  const [editingBookmark, setEditingBookmark] = useState<Bookmark | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editFolderId, setEditFolderId] = useState('bar');

  // Creating folder state
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  const loadData = () => {
    setBookmarks(BookmarkService.getBookmarks());
    setFolders(BookmarkService.getFolders());
  };

  useEffect(() => {
    if (isOpen) {
      loadData();
      setSearchQuery('');
      setEditingBookmark(null);
      setIsCreatingFolder(false);
      setShowImport(false);
    }
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && initialFolderId) setSelectedFolderId(initialFolderId);
  }, [isOpen, initialFolderId]);

  // Installed browsers are looked up when the import menu opens
  useEffect(() => {
    if (!showImport || !bookmarksApi) return;
    let cancelled = false;
    setSources(null);
    bookmarksApi.listSources().then(
      (list) => !cancelled && setSources(list),
      () => !cancelled && setSources([])
    );
    return () => {
      cancelled = true;
    };
  }, [showImport, bookmarksApi]);

  if (!isOpen) return null;

  const changed = () => {
    loadData();
    onChange?.();
  };

  const finishImport = (result: BookmarkImportResult) => {
    if (result.canceled) return;
    if (!result.ok || !result.tree) {
      onNotice?.(t('bookmarks.importFailed', { error: result.error || '?' }), 'error');
      return;
    }
    if (!result.counts?.urls) {
      onNotice?.(t('bookmarks.importEmpty'), 'error');
      return;
    }
    const summary = BookmarkService.importTree(result.tree);
    // Chromium writes localStorage lazily: keep a large import even if the browser crashes soon after
    window.electronAPI?.flushUiStorage?.();
    setShowImport(false);
    setSelectedFolderId('all');
    changed();
    onNotice?.(t('bookmarks.importDone', summary));
  };

  const runImport = async (load: () => Promise<BookmarkImportResult>) => {
    if (busy) return;
    setBusy(true);
    try {
      finishImport(await load());
    } catch (err) {
      onNotice?.(t('bookmarks.importFailed', { error: String((err as Error)?.message || err) }), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async () => {
    if (!bookmarksApi || busy) return;
    setShowImport(false);
    setBusy(true);
    try {
      const result = await bookmarksApi.exportHtml({
        bookmarks: BookmarkService.getBookmarks(),
        folders: BookmarkService.getFolders(),
        barTitle: t('bookmarks.barFolder'),
        otherTitle: t('bookmarks.otherBookmarks'),
      });
      if (result.ok) onNotice?.(t('bookmarks.exportDone', { count: result.count || 0, path: result.path || '' }));
      else if (!result.canceled) onNotice?.(t('bookmarks.exportFailed', { error: result.error || '?' }), 'error');
    } finally {
      setBusy(false);
    }
  };

  const folderLabel = (f: BookmarkFolder) =>
    f.id === 'bar' ? t('bookmarks.barFolder') : f.id === 'other' ? t('bookmarks.otherBookmarks') : BookmarkService.folderPath(f.id, folders);

  const filteredBookmarks = bookmarks.filter((b) => {
    if (selectedFolderId !== 'all' && b.folderId !== selectedFolderId) {
      return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      return b.title.toLowerCase().includes(q) || b.url.toLowerCase().includes(q);
    }
    return true;
  });

  const handleDeleteBookmark = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = BookmarkService.removeBookmark(id);
    setBookmarks(updated);
    onChange?.();
  };

  const handleStartEdit = (b: Bookmark, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingBookmark(b);
    setEditTitle(b.title);
    setEditUrl(b.url);
    setEditFolderId(b.folderId || 'bar');
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBookmark) return;
    const updated = BookmarkService.updateBookmark(editingBookmark.id, {
      title: editTitle,
      url: editUrl,
      folderId: editFolderId,
    });
    setBookmarks(updated);
    setEditingBookmark(null);
    onChange?.();
  };

  const handleCreateFolder = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    BookmarkService.createFolder(newFolderName.trim());
    setFolders(BookmarkService.getFolders());
    onChange?.();
    setNewFolderName('');
    setIsCreatingFolder(false);
  };

  const handleDeleteFolder = (folderId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    BookmarkService.deleteFolder(folderId);
    changed();
    if (selectedFolderId === folderId) {
      setSelectedFolderId('all');
    }
  };

  const handleItemClick = (url: string) => {
    onNavigate(url);
    onClose();
  };

  // "All" drops into the bookmarks bar
  const dropFolderId = selectedFolderId === 'all' ? 'bar' : selectedFolderId;
  const dropFolderName =
    dropFolderId === 'bar'
      ? t('bookmarks.barFolder')
      : dropFolderId === 'other'
      ? t('bookmarks.otherBookmarks')
      : folders.find((f) => f.id === dropFolderId)?.name || t('bookmarks.barFolder');

  return (
    <div
      data-panel="bookmarks"
      onDragOver={(e) => {
        if (!onDropTab || !e.dataTransfer.types.includes(TAB_DRAG_TYPE)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        if (!isTabOver) setIsTabOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setIsTabOver(false);
      }}
      onDrop={(e) => {
        const tabId = e.dataTransfer.getData(TAB_DRAG_TYPE);
        setIsTabOver(false);
        if (!tabId || !onDropTab) return;
        e.preventDefault();
        e.stopPropagation();
        if (onDropTab(tabId, dropFolderId)) loadData();
      }}
      className="fixed top-[calc(var(--fb-top-chrome))] bottom-0 right-0 z-50 w-full max-w-sm sm:max-w-md bg-[var(--fb-surface)] border-l border-[var(--fb-border)] shadow-[var(--fb-shadow-pop)] flex flex-col text-neutral-200 animate-slide-left">
      {isTabOver && (
        <div
          id="bookmarks-drop-overlay"
          className="absolute inset-2 z-10 rounded-[var(--fb-radius-lg)] border-2 border-dashed border-emerald-500/70 bg-emerald-500/10 flex items-center justify-center text-center px-6 text-sm text-emerald-200 pointer-events-none"
        >
          {t('bookmarks.dropTabInto', { folder: dropFolderName })}
        </div>
      )}
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-5 py-4 border-b border-white/[0.08] bg-[var(--fb-bg)]/80">
        <div className="flex items-center gap-2.5 min-w-0">
          <BookmarkIcon className="w-4 h-4 text-emerald-400 shrink-0" />
          <h2 className="text-sm font-semibold text-white tracking-wide truncate">{t('bookmarks.title')}</h2>
          <span className="shrink-0 text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/[0.06] text-neutral-400">
            Ctrl+D
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {bookmarksApi && (
            <div className="relative">
              <button
                id="btn-bookmarks-import"
                type="button"
                onClick={() => setShowImport((v) => !v)}
                disabled={busy}
                className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                  showImport ? 'bg-white/[0.08] text-white' : 'text-neutral-400 hover:text-white hover:bg-white/[0.08]'
                }`}
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                <span>{t('bookmarks.import')}</span>
              </button>
              {showImport && (
                <div
                  id="bookmarks-import-menu"
                  className="absolute right-0 top-8 w-72 max-w-[calc(100vw-24px)] p-1.5 rounded-[var(--fb-radius-lg)] bg-[var(--fb-surface)] border border-[var(--fb-border)] shadow-[var(--fb-shadow-pop)] z-50 text-xs text-neutral-200 animate-fade-in"
                >
                  <button
                    type="button"
                    data-import="file"
                    disabled={busy}
                    onClick={() => runImport(() => bookmarksApi.importFile())}
                    className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-white/[0.08] flex items-start gap-2 text-neutral-200 hover:text-white"
                  >
                    <FileText className="w-3.5 h-3.5 mt-0.5 text-neutral-400 shrink-0" />
                    <span className="min-w-0">
                      <span className="block">{t('bookmarks.importFromFile')}</span>
                      <span className="block text-[10px] text-neutral-500">{t('bookmarks.importFileHint')}</span>
                    </span>
                  </button>
                  <div className="my-1 border-t border-white/[0.06]" />
                  <div className="px-2.5 pt-1 pb-1 text-[10px] uppercase tracking-wider text-neutral-500 font-mono">
                    {t('bookmarks.importFromBrowser')}
                  </div>
                  {sources === null && (
                    <div className="px-2.5 py-1.5 text-neutral-500 flex items-center gap-2">
                      <Loader2 className="w-3 h-3 animate-spin" /> {t('bookmarks.searchingBrowsers')}
                    </div>
                  )}
                  {sources !== null && sources.length === 0 && (
                    <div className="px-2.5 py-1.5 text-neutral-500">{t('bookmarks.noBrowsers')}</div>
                  )}
                  {sources?.map((src) => (
                    <button
                      key={src.id}
                      type="button"
                      data-import={src.id}
                      disabled={busy}
                      onClick={() => runImport(() => bookmarksApi.importSource(src.id))}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-white/[0.08] flex items-center gap-2 text-neutral-200 hover:text-white"
                    >
                      <Globe className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                      <span className="truncate flex-1">{src.browser}</span>
                      {src.profile && <span className="truncate max-w-[45%] text-[10px] text-neutral-500">{src.profile}</span>}
                    </button>
                  ))}
                  <div className="my-1 border-t border-white/[0.06]" />
                  <button
                    type="button"
                    data-export="html"
                    disabled={busy}
                    onClick={handleExport}
                    className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-white/[0.08] flex items-center gap-2 text-neutral-200 hover:text-white"
                  >
                    <Download className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                    <span>{t('bookmarks.export')}</span>
                  </button>
                </div>
              )}
            </div>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-neutral-400 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Search Bar */}
      <div className="p-3 border-b border-white/[0.06] space-y-2.5 bg-neutral-950/30">
        <div className="relative flex items-center bg-white/[0.03] border border-white/10 rounded-lg px-2.5 py-1.5">
          <Search className="w-3.5 h-3.5 text-neutral-400 mr-2 shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('bookmarks.searchPlaceholder')}
            className="w-full bg-transparent text-xs text-white placeholder-neutral-500 focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-neutral-400 hover:text-white text-xs cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Folders Navigation Bar */}
        <div className="flex items-start justify-between gap-1 pb-0.5 text-xs">
          <div className="flex flex-wrap items-center gap-1 max-h-28 overflow-y-auto min-w-0">
            <button
              type="button"
              onClick={() => setSelectedFolderId('all')}
              className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                selectedFolderId === 'all'
                  ? 'bg-white/[0.08] text-white border border-white/10'
                  : 'bg-white/[0.03] text-neutral-400 hover:text-white'
              }`}
            >
              {t('bookmarks.all')}
            </button>
            {folders.map((f) => (
              <div key={f.id} className="relative group/fld flex items-center">
                <button
                  type="button"
                  onClick={() => setSelectedFolderId(f.id)}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                    selectedFolderId === f.id
                      ? 'bg-white/[0.08] text-white border border-white/10'
                      : 'bg-white/[0.03] text-neutral-400 hover:text-white'
                  }`}
                >
                  <Folder className="w-3 h-3" style={f.color ? { color: GROUP_COLOR_HEX[f.color] } : undefined} />
                  <span className="whitespace-nowrap">{folderLabel(f)}</span>
                </button>
                {f.id !== 'bar' && f.id !== 'other' && (
                  <button
                    type="button"
                    onClick={(e) => handleDeleteFolder(f.id, e)}
                    title={t('bookmarks.deleteFolder')}
                    className="ml-0.5 p-1 rounded hover:bg-neutral-800 text-neutral-500 hover:text-red-400"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setIsCreatingFolder(!isCreatingFolder)}
            title={t('bookmarks.createFolder')}
            className="p-1.5 rounded-lg bg-neutral-800/80 hover:bg-neutral-700 text-neutral-400 hover:text-emerald-400 shrink-0 transition-colors"
          >
            <FolderPlus className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* New Folder Inline Form */}
        {isCreatingFolder && (
          <form onSubmit={handleCreateFolder} className="flex gap-2 items-center pt-1 animate-fade-in">
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder={t('bookmarks.folderNamePlaceholder')}
              className="flex-1 px-3 py-1.5 rounded-lg bg-neutral-950 border border-white/15 text-xs text-white focus:outline-none focus:border-emerald-500"
              autoFocus
            />
            <button
              type="submit"
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium"
            >
              {t('bookmarks.add')}
            </button>
          </form>
        )}
      </div>

      {/* Edit Bookmark Modal / Drawer Overlay */}
      {editingBookmark && (
        <div className="p-4 bg-neutral-950 border-b border-white/10 space-y-3 animate-fade-in text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-white">{t('bookmarks.editBookmark')}</span>
            <button
              type="button"
              onClick={() => setEditingBookmark(null)}
              className="text-neutral-400 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <form onSubmit={handleSaveEdit} className="space-y-2">
            <div>
              <label className="text-[10px] text-neutral-400 uppercase font-mono">{t('bookmarks.fieldTitle')}</label>
              <input
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full mt-1 px-3 py-1.5 rounded-lg bg-neutral-900 border border-white/15 text-xs text-white focus:outline-none focus:border-emerald-500"
                required
              />
            </div>
            <div>
              <label className="text-[10px] text-neutral-400 uppercase font-mono">{t('bookmarks.fieldUrl')}</label>
              <input
                type="url"
                value={editUrl}
                onChange={(e) => setEditUrl(e.target.value)}
                className="w-full mt-1 px-3 py-1.5 rounded-lg bg-neutral-900 border border-white/15 text-xs text-white focus:outline-none focus:border-emerald-500 font-mono"
                required
              />
            </div>
            <div>
              <label className="text-[10px] text-neutral-400 uppercase font-mono">{t('bookmarks.fieldFolder')}</label>
              <select
                value={editFolderId}
                onChange={(e) => setEditFolderId(e.target.value)}
                className="w-full mt-1 px-3 py-1.5 rounded-lg bg-neutral-900 border border-white/15 text-xs text-white focus:outline-none focus:border-emerald-500"
              >
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {folderLabel(f)}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingBookmark(null)}
                className="px-3 py-1.5 rounded-lg bg-neutral-800 text-neutral-300 hover:bg-neutral-700"
              >
                {t('bookmarks.cancel')}
              </button>
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium"
              >
                {t('bookmarks.saveChanges')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Bookmarks List */}
      <div className="flex-1 overflow-y-auto p-4 space-y-2">
        {filteredBookmarks.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-64 text-center text-neutral-500 space-y-3">
            <BookmarkIcon className="w-10 h-10 stroke-[1.5] text-neutral-600" />
            <div>
              <p className="text-sm font-medium text-neutral-400">{t('bookmarks.noBookmarks')}</p>
              <p className="text-xs text-neutral-600 mt-1 max-w-xs">
                {t('bookmarks.shortcutTip')}
              </p>
            </div>
          </div>
        ) : (
          filteredBookmarks.map((bookmark) => (
            <div
              key={bookmark.id}
              onClick={() => handleItemClick(bookmark.url)}
              className="group relative flex items-center justify-between p-2.5 rounded-lg bg-white/[0.02] hover:bg-white/[0.06] border border-white/[0.05] hover:border-white/10 cursor-pointer transition-colors"
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1 mr-2">
                {bookmark.favicon ? (
                  <img
                    src={bookmark.favicon}
                    alt=""
                    className="w-4 h-4 rounded shrink-0 object-contain"
                    onError={(e) => {
                      (e.target as HTMLElement).style.display = 'none';
                    }}
                  />
                ) : (
                  <Globe className="w-4 h-4 text-neutral-500 shrink-0" />
                )}

                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-neutral-200 group-hover:text-white truncate transition-colors">
                    {bookmark.title}
                  </div>
                  <div className="text-[11px] text-neutral-500 font-mono truncate">
                    {bookmark.url}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={(e) => handleStartEdit(bookmark, e)}
                  title={t('bookmarks.editTooltip')}
                  className="opacity-0 group-hover:opacity-100 p-1 rounded-md text-neutral-400 hover:text-white hover:bg-white/10 transition-all"
                >
                  <Edit2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={(e) => handleDeleteBookmark(bookmark.id, e)}
                  title={t('bookmarks.deleteTooltip')}
                  className="opacity-0 group-hover:opacity-100 p-1 rounded-md text-neutral-400 hover:text-rose-400 hover:bg-rose-500/10 transition-all"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
