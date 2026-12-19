// Freedom Browser - printing a tab and saving it as PDF.
const { dialog } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { tabContents } = require('./contents.cjs');
const { state, handleUi } = require('./context.cjs');

// Chromium's PDF viewer shows the document in a frame of its own extension
const PDF_VIEWER = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/';
const isPdfView = (contents) => contents.mainFrame.framesInSubtree.some((frame) => frame.url.startsWith(PDF_VIEWER));

/** Page title as a file name that every system accepts */
function pdfFileName(title) {
  const name = String(title || '').replace(/[\u0000-\u001f<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120).replace(/[. ]+$/, '');
  return `${name || 'page'}.pdf`;
}

function printPage(contents) {
  return new Promise((resolve) => {
    try {
      contents.print({ silent: false, printBackground: true }, (ok, reason) => resolve({
        ok,
        canceled: !ok && /cancel/i.test(reason || ''),
        // Chromium's two ways to say it: "Failed to enumerate printers", "No printers available on the network"
        noPrinter: !ok && /printers/i.test(reason || ''),
        error: ok ? undefined : reason,
      }));
    } catch (err) {
      resolve({ ok: false, error: err.message });
    }
  });
}

async function savePageAsPdf(contents) {
  // An open PDF is saved as it is, not as a print of the viewer
  if (isPdfView(contents)) {
    contents.downloadURL(contents.getURL());
    return { ok: true };
  }
  const { getDownloadsDir } = require('./downloads.cjs');
  const { canceled, filePath } = await dialog.showSaveDialog(state.mainWindow, {
    defaultPath: path.join(getDownloadsDir(), pdfFileName(contents.getTitle())),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (canceled || !filePath) return { ok: false, canceled: true };
  if (contents.isDestroyed()) return { ok: false, error: 'the tab was closed' };
  try {
    const data = await contents.printToPDF({ printBackground: true, preferCSSPageSize: true, pageSize: 'A4' });
    await fs.promises.writeFile(filePath, data);
    return { ok: true, id: `pdf-${crypto.randomUUID()}`, path: filePath, size: data.length };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

const forTab = (action) => async (event, webContentsId) => {
  const contents = tabContents(webContentsId);
  return contents ? action(contents) : { ok: false, error: 'no page' };
};
handleUi('tab_print', forTab(printPage));
handleUi('tab_save_pdf', forTab(savePageAsPdf));

module.exports = { pdfFileName };
