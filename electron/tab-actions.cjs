// Freedom Browser - things the UI does to a tab's page: picture in picture, zoom.
const { webContents } = require('electron');
const { handleUi } = require('./context.cjs');
const { isWebviewId } = require('./contents.cjs');

// ---- Picture in picture ----
// Runs in each frame with a user gesture (requestPictureInPicture needs one). Leaves picture in picture
// when a video is already in it, otherwise takes the playing video, or the largest one.
const PIP_SCRIPT = `(async () => {
  if (document.pictureInPictureElement) { await document.exitPictureInPicture(); return 'exited'; }
  if (!document.pictureInPictureEnabled) return 'none';
  const videos = [...document.querySelectorAll('video')].filter((v) => v.readyState > 0);
  if (!videos.length) return 'none';
  const area = (v) => { const r = v.getBoundingClientRect(); return r.width * r.height; };
  videos.sort((a, b) => (Number(!b.paused) - Number(!a.paused)) || (area(b) - area(a)));
  const video = videos[0];
  video.disablePictureInPicture = false;
  await video.requestPictureInPicture();
  return 'entered';
})().catch((err) => 'error: ' + err.message)`;

async function togglePictureInPicture(contents, preferredFrame) {
  if (!contents || contents.isDestroyed()) return 'none';
  const frames = [];
  if (preferredFrame && !preferredFrame.isDestroyed?.()) frames.push(preferredFrame);
  for (const frame of contents.mainFrame.framesInSubtree) if (!frames.includes(frame)) frames.push(frame);
  for (const frame of frames) {
    try {
      const result = await frame.executeJavaScript(PIP_SCRIPT, true);
      if (result === 'entered' || result === 'exited') return result;
    } catch {}
  }
  return 'none';
}

handleUi('tab_picture_in_picture', async (event, webContentsId) => {
  if (!isWebviewId(webContentsId)) return 'none';
  return togglePictureInPicture(webContents.fromId(Number(webContentsId)));
});

// Direct WebContents Zoom Factor Handler
handleUi('set_zoom_factor', (event, { webContentsId, factor }) => {
  try {
    const target = webContents.fromId(webContentsId);
    const value = Number(factor);
    if (target && !target.isDestroyed() && target.getType() === 'webview' && value >= 0.25 && value <= 5) {
      target.setZoomFactor(value);
      return true;
    }
  } catch (err) {
    console.warn('Failed to set zoom factor:', err);
  }
  return false;
});

module.exports = { togglePictureInPicture };
