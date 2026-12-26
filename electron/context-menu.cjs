// Freedom Browser - the native right-click menu of web pages.
const { Menu, MenuItem, clipboard, session } = require('electron');
const { state } = require('./context.cjs');
const { isWebTabUrl, lastInputAt } = require('./contents.cjs');
const { togglePictureInPicture } = require('./tab-actions.cjs');

const MENU_STRINGS = {
  en: {
    openLink: 'Open Link',
    openLinkNewTab: 'Open Link in New Tab',
    openLinkBgTab: 'Open Link in Background Tab',
    copyLinkAddress: 'Copy Link Address',
    openImageNewTab: 'Open Image in New Tab',
    saveImageAs: 'Save Image As...',
    copyImageAddress: 'Copy Image Address',
    copy: 'Copy',
    searchWebFor: 'Search Web for "%s"',
    cut: 'Cut',
    paste: 'Paste',
    selectAll: 'Select All',
    back: 'Back',
    forward: 'Forward',
    reload: 'Reload',
    print: 'Print...',
    savePdf: 'Save as PDF...',
    reader: 'Reader View',
    inspectElement: 'Inspect Element',
    noSpellingSuggestions: 'No spelling suggestions',
    addToDictionary: 'Add to Dictionary',
    pictureInPicture: 'Picture in Picture',
  },
  ru: {
    openLink: 'Открыть ссылку',
    openLinkNewTab: 'Открыть ссылку в новой вкладке',
    openLinkBgTab: 'Открыть ссылку в фоновой вкладке',
    copyLinkAddress: 'Копировать адрес ссылки',
    openImageNewTab: 'Открыть изображение в новой вкладке',
    saveImageAs: 'Сохранить изображение как...',
    copyImageAddress: 'Копировать адрес изображения',
    copy: 'Копировать',
    searchWebFor: 'Искать в Интернете "%s"',
    cut: 'Вырезать',
    paste: 'Вставить',
    selectAll: 'Выбрать все',
    back: 'Назад',
    forward: 'Вперед',
    reload: 'Перезагрузить',
    print: 'Печать...',
    savePdf: 'Сохранить как PDF...',
    reader: 'Режим чтения',
    inspectElement: 'Исследовать элемент',
    noSpellingSuggestions: 'Нет вариантов исправления',
    addToDictionary: 'Добавить в словарь',
    pictureInPicture: 'Картинка в картинке',
  },
};

function showContextMenu(contents, params) {
  const menu = new Menu();
  const i18n = MENU_STRINGS[state.language] || MENU_STRINGS.en;
  // Same rule as links opened by the page itself: no file://, javascript: or internal URLs from web pages.
  // Tabs opened from an incognito tab stay incognito.
  const isPrivate = contents.session !== session.defaultSession;
  const canOpen = (target) => isWebTabUrl(target, contents);

  // 0. Spelling: suggestions for the word under the cursor (Settings → Main → Spell check)
  if (params.isEditable && params.misspelledWord) {
    const suggestions = (params.dictionarySuggestions || []).slice(0, 6);
    for (const word of suggestions) {
      menu.append(new MenuItem({ label: word, click: () => contents.replaceMisspelling(word) }));
    }
    if (suggestions.length === 0) menu.append(new MenuItem({ label: i18n.noSpellingSuggestions, enabled: false }));
    menu.append(new MenuItem({ type: 'separator' }));
    menu.append(new MenuItem({
      label: i18n.addToDictionary,
      click: () => contents.session.addWordToSpellCheckerDictionary(params.misspelledWord),
    }));
    menu.append(new MenuItem({ type: 'separator' }));
  }

  // 1. Link Actions
  if (params.linkURL) {
    if (canOpen(params.linkURL)) {
      menu.append(new MenuItem({
        label: i18n.openLink,
        click: () => { contents.loadURL(params.linkURL); },
      }));
      menu.append(new MenuItem({
        label: i18n.openLinkNewTab,
        click: () => {
          if (state.mainWindow && !state.mainWindow.isDestroyed()) {
            state.mainWindow.webContents.send('webview-open-tab', { url: params.linkURL, active: true, isPrivate });
          }
        },
      }));
      menu.append(new MenuItem({
        label: i18n.openLinkBgTab,
        click: () => {
          if (state.mainWindow && !state.mainWindow.isDestroyed()) {
            state.mainWindow.webContents.send('webview-open-tab', { url: params.linkURL, active: false, isPrivate });
          }
        },
      }));
    }
    menu.append(new MenuItem({
      label: i18n.copyLinkAddress,
      click: () => { clipboard.writeText(params.linkURL); },
    }));
    menu.append(new MenuItem({ type: 'separator' }));
  }

  // 2. Image Actions
  if (params.mediaType === 'image' && params.srcURL) {
    if (canOpen(params.srcURL)) {
      menu.append(new MenuItem({
        label: i18n.openImageNewTab,
        click: () => {
          if (state.mainWindow && !state.mainWindow.isDestroyed()) {
            state.mainWindow.webContents.send('webview-open-tab', { url: params.srcURL, active: true, isPrivate });
          }
        },
      }));
    }
    menu.append(new MenuItem({
      label: i18n.saveImageAs,
      click: () => {
        lastInputAt.set(contents, Date.now());
        contents.downloadURL(params.srcURL);
      },
    }));
    menu.append(new MenuItem({
      label: i18n.copyImageAddress,
      click: () => { clipboard.writeText(params.srcURL); },
    }));
    menu.append(new MenuItem({ type: 'separator' }));
  }

  // 2b. Video: picture in picture (also in the tab's own menu, for players that hide this menu)
  if (params.mediaType === 'video') {
    menu.append(new MenuItem({
      label: i18n.pictureInPicture,
      click: () => { togglePictureInPicture(contents, params.frame).catch(() => {}); },
    }));
    menu.append(new MenuItem({ type: 'separator' }));
  }

  // 3. Text Selection Actions
  if (params.selectionText && params.selectionText.trim().length > 0) {
    const text = params.selectionText.trim();
    // In a text field the editing block below has its own Copy
    if (!params.isEditable) {
      menu.append(new MenuItem({
        label: i18n.copy,
        role: 'copy',
      }));
    }
    const truncated = text.length > 25 ? text.substring(0, 25) + '...' : text;
    menu.append(new MenuItem({
      label: i18n.searchWebFor.replace('%s', truncated),
      click: () => {
        if (state.mainWindow && !state.mainWindow.isDestroyed()) {
          state.mainWindow.webContents.send('webview-search-text', { text, isPrivate });
        }
      },
    }));
    menu.append(new MenuItem({ type: 'separator' }));
  }

  // 4. Editable Inputs
  if (params.isEditable) {
    menu.append(new MenuItem({ label: i18n.cut, role: 'cut', enabled: params.editFlags.canCut }));
    menu.append(new MenuItem({ label: i18n.copy, role: 'copy', enabled: params.editFlags.canCopy }));
    menu.append(new MenuItem({ label: i18n.paste, role: 'paste', enabled: params.editFlags.canPaste }));
    menu.append(new MenuItem({ label: i18n.selectAll, role: 'selectAll' }));
    menu.append(new MenuItem({ type: 'separator' }));
  }

  // 5. Page Navigation Actions
  menu.append(new MenuItem({
    label: i18n.back,
    enabled: contents.canGoBack(),
    click: () => { contents.goBack(); },
  }));
  menu.append(new MenuItem({
    label: i18n.forward,
    enabled: contents.canGoForward(),
    click: () => { contents.goForward(); },
  }));
  menu.append(new MenuItem({
    label: i18n.reload,
    accelerator: 'CmdOrCtrl+R',
    click: () => { contents.reload(); },
  }));

  // The UI runs both, so the result and errors show up in one place
  const askUi = (action) => () => state.mainWindow?.webContents.send('webview-page-action', { webContentsId: contents.id, action });
  menu.append(new MenuItem({ type: 'separator' }));
  if (/^(https?|freedom-reader):/i.test(contents.getURL())) {
    menu.append(new MenuItem({ label: i18n.reader, accelerator: 'F9', registerAccelerator: false, click: askUi('reader') }));
  }
  menu.append(new MenuItem({ label: i18n.print, accelerator: 'CmdOrCtrl+P', registerAccelerator: false, click: askUi('print') }));
  menu.append(new MenuItem({ label: i18n.savePdf, click: askUi('save-pdf') }));

  // 6. Developer Tools / Inspect Element
  menu.append(new MenuItem({ type: 'separator' }));
  menu.append(new MenuItem({
    label: i18n.inspectElement,
    click: () => {
      contents.inspectElement(params.x, params.y);
      if (!contents.isDevToolsOpened?.()) {
        contents.openDevTools({ mode: 'detach' });
      }
    },
  }));

  menu.popup({ window: state.mainWindow });
}

module.exports = { showContextMenu };
