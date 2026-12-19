// Freedom Browser - the page or file named on the command line.
const os = require('os');
const path = require('path');
const url = require('url');

// Extract local HTML file path or Web URL from CLI arguments (for "Open with" -> Freedom Browser)
function extractFileUrlFromArgs(argv, workingDir = process.cwd()) {
  if (!Array.isArray(argv) || argv.length === 0) return null;

  for (let i = 1; i < argv.length; i++) {
    const rawArg = argv[i];
    if (!rawArg || typeof rawArg !== 'string') continue;

    // Remove wrapping quotes if present
    const trimmed = rawArg.trim().replace(/^["']|["']$/g, '');
    if (!trimmed) continue;

    // Ignore electron flags, chromium switches, dev flags
    if (trimmed.startsWith('--') || trimmed.startsWith('-')) continue;

    // Ignore app entry points, wrappers, and executables
    const baseName = path.basename(trimmed).toLowerCase();
    if (
      trimmed === '.' ||
      baseName === 'main.cjs' ||
      baseName === 'electron' ||
      baseName === 'electron.exe' ||
      baseName === 'freedom' ||
      baseName === 'freedom.exe' ||
      baseName === 'freedom browser' ||
      baseName === 'freedom browser.exe' ||
      baseName === 'freedom-browser' ||
      baseName.endsWith('.appimage') ||
      trimmed.includes('node_modules/electron')
    ) {
      continue;
    }

    // 1. Direct Web/File URLs
    if (
      trimmed.startsWith('file://') ||
      trimmed.startsWith('http://') ||
      trimmed.startsWith('https://') ||
      trimmed.startsWith('freedom://')
    ) {
      return trimmed;
    }

    // 2. Local File Paths (e.g. /home/.../page.html or C:\...\page.html or ./page.html or sample.html)
    const isWindowsPath = /^[a-zA-Z]:[/\\]/.test(trimmed);
    const isAbsoluteUnix = trimmed.startsWith('/');
    const isRelative = trimmed.startsWith('./') || trimmed.startsWith('../') || trimmed.startsWith('~');
    const isDocFile = /\.(html?|xhtml|shtml|xml|svg|txt|pdf)$/i.test(trimmed);

    if (isWindowsPath) {
      const normalized = trimmed.replace(/\\/g, '/');
      return 'file:///' + encodeURI(normalized);
    }

    if (isAbsoluteUnix || isRelative || isDocFile) {
      try {
        let absPath;
        if (trimmed.startsWith('~')) {
          absPath = path.join(os.homedir(), trimmed.slice(1));
        } else {
          absPath = path.isAbsolute(trimmed) ? trimmed : path.resolve(workingDir, trimmed);
        }
        return url.pathToFileURL(absPath).toString();
      } catch (err) {
        console.warn('Failed to parse file path arg:', trimmed, err);
      }
    }
  }

  return null;
}

module.exports = { extractFileUrlFromArgs };
