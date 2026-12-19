// Freedom Browser - Word documents in tabs (docx-viewer.cjs).
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const { state, handleUi } = require('./context.cjs');
const { createDocxViewer, isDocxName } = require('./docx-viewer.cjs');

const docxViewer = createDocxViewer({ app, getLanguage: () => state.language });

// Downloads panel → "Open in browser" for a downloaded .docx: the viewer address for a new tab
handleUi('docx_view_url', (event, filePath) => {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath) || !isDocxName(filePath)) return null;
  try {
    if (!fs.statSync(filePath).isFile()) return null;
  } catch {
    return null;
  }
  return docxViewer.urlForLocalFile(filePath);
});

module.exports = { docxViewer };
