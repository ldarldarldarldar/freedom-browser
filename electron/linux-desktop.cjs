// Freedom Browser - launcher entry and "Open with" registration on Linux.
const { app } = require('electron');
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Register desktop file and MIME association in Linux environment so "Open With" / "Открыть с помощью" lists Freedom Browser
function registerLinuxDesktopIntegration() {
  if (process.platform !== 'linux' || !app.isPackaged) return;
  try {
    const homeDir = os.homedir();
    const appsDir = path.join(homeDir, '.local', 'share', 'applications');
    const iconsDir = path.join(homeDir, '.local', 'share', 'icons', 'hicolor', '512x512', 'apps');
    fs.mkdirSync(appsDir, { recursive: true });
    fs.mkdirSync(iconsDir, { recursive: true });

    const targetExec = process.env.APPIMAGE || process.execPath;

    // Copy icon
    const srcIcon = path.join(__dirname, '../build/icons/512x512.png');
    const destIcon = path.join(iconsDir, 'freedom-browser.png');
    if (fs.existsSync(srcIcon)) {
      try {
        fs.copyFileSync(srcIcon, destIcon);
      } catch {}
    }

    const desktopFile = path.join(appsDir, 'freedom-browser.desktop');
    const desktopContent = `[Desktop Entry]
Name=Freedom Browser
GenericName=Web Browser
Comment=Lightweight, fast, and privacy-focused desktop web browser
Exec="${targetExec.replace(/(["`$\\])/g, '\\\\$1')}" %U
Terminal=false
Type=Application
Icon=freedom-browser
StartupWMClass=freedom-browser
MimeType=text/html;text/xml;application/xhtml+xml;x-scheme-handler/http;x-scheme-handler/https;
Categories=Network;WebBrowser;
`;

    fs.writeFileSync(desktopFile, desktopContent, 'utf8');

    // Lists the browser under "Open with". Becoming the default browser stays the user's decision,
    // so ~/.config/mimeapps.list is not touched.
    execFile('update-desktop-database', [appsDir], () => {});
  } catch (err) {
    console.warn('Failed to register Linux desktop integration:', err);
  }
}

module.exports = { registerLinuxDesktopIntegration };
