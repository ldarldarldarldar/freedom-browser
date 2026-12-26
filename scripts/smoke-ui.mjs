// End-to-end check of the packaged browser: starts it with a throwaway profile and drives the real UI over CDP.
//   node scripts/smoke-ui.mjs <path to freedom-browser executable> [extra browser arguments]
// Linux: runs on an Xvfb of its own, with a fake HOME, so it never touches the desktop or the real profile.
// Windows: the profile folder cannot be redirected, so it runs only in CI, on a machine that is thrown away.
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

const [executable, ...extraArgs] = process.argv.slice(2);
const isLinux = process.platform === 'linux';
if (!executable || !fs.existsSync(executable)) {
  console.error('Usage: node scripts/smoke-ui.mjs <path to freedom-browser executable> [browser arguments]');
  process.exit(2);
}
if (!isLinux && !process.env.CI) {
  console.error('Outside Linux this test would use the real browser profile, so it runs only in CI');
  process.exit(2);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, check, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await sleep(40);
  }
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'freedom-smoke-'));
const downloads = path.join(work, 'Downloads');
const children = [];
const servers = [];

async function testEnvironment() {
  if (!isLinux) return process.env;
  for (const dir of ['.config', '.local/share', '.cache', 'run', 'Downloads']) fs.mkdirSync(path.join(work, dir), { recursive: true });
  fs.chmodSync(path.join(work, 'run'), 0o700);
  fs.writeFileSync(path.join(work, '.config/user-dirs.dirs'), 'XDG_DOWNLOAD_DIR="$HOME/Downloads"\n');
  const xvfb = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '1400x900x24', '-nolisten', 'tcp'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
  children.push(xvfb);
  const display = await new Promise((resolve, reject) => {
    xvfb.stdio[3].once('data', (data) => resolve(String(data).trim()));
    xvfb.once('error', reject);
    xvfb.once('exit', () => reject(new Error('Xvfb did not start')));
  });
  // Built from scratch: no WAYLAND_DISPLAY and no session bus, or windows and file dialogs reach the real desktop
  return {
    PATH: process.env.PATH, USER: process.env.USER || '', LANG: 'en_US.UTF-8', HOME: work,
    XDG_CONFIG_HOME: path.join(work, '.config'), XDG_DATA_HOME: path.join(work, '.local/share'),
    XDG_CACHE_HOME: path.join(work, '.cache'), XDG_RUNTIME_DIR: path.join(work, 'run'),
    XDG_SESSION_TYPE: 'x11', GDK_BACKEND: 'x11', GTK_USE_PORTAL: '0',
    DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent', DISPLAY: `:${display}`,
  };
}

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => { servers.push(server); resolve(server.address().port); }));
const ARTICLE_TEXT = `${'Reader text goes on for a while, because an article is recognised by long paragraphs with commas, full stops and real sentences in them. '.repeat(4)}`;
const PAGES = {
  '/article': `<title>Long Article</title><nav><a href="/one">menu entry</a></nav><article><h1>Long Article</h1>${`<p>${ARTICLE_TEXT}</p>`.repeat(6)}<p><a id="more" href="/two">read more</a><img src="/hello.txt" onerror="window.pwned = 1"><a href="javascript:alert(1)">bad link</a></p><script>window.pageScript = 1</script></article><aside>advert block</aside>`,
  '/one': '<title>Page One</title><h1>one</h1><a id="next" href="/two">next</a> <a id="blank" href="/three" target="_blank">new tab</a> <a id="file" href="/hello.txt" download>file</a>',
  '/two': '<title>Page Two</title><h1>two</h1>',
  '/three': '<title>Page Three</title><h1>three</h1>',
  '/edit': '<title>Edit Page</title><h1>edit</h1><input id="text"> <a id="away" href="/two">away</a><script>addEventListener("beforeunload", (e) => { if (document.getElementById("text").value) e.preventDefault(); })</script>',
  '/popup': '<title>Popup Page</title><script>window.open("/three")</script>',
};
function servePage(request, response) {
  const { pathname } = new URL(request.url, 'http://localhost');
  if (pathname === '/hello.txt') {
    response.writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="hello.txt"' });
    return response.end('hello from the smoke test');
  }
  if (pathname === '/secret') {
    const allowed = request.headers.authorization === `Basic ${Buffer.from('user:пароль').toString('base64')}`;
    response.writeHead(allowed ? 200 : 401, { 'content-type': 'text/html; charset=utf-8', ...(allowed ? {} : { 'www-authenticate': 'Basic realm="smoke", charset="UTF-8"' }) });
    return response.end(allowed ? '<title>Secret Page</title>' : '<title>Denied</title><h1>denied</h1>');
  }
  // The strictest policy real sites use: reader view must not depend on the page's own rules
  const policy = pathname === '/article' ? { 'content-security-policy': "default-src 'self' 'unsafe-inline'; require-trusted-types-for 'script'; trusted-types 'none'" } : {};
  response.writeHead(PAGES[pathname] ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', ...policy });
  return response.end(PAGES[pathname] || '<title>Missing</title>');
}

// A self-signed certificate for the "connection is not private" page; null when openssl is missing
function selfSigned() {
  const key = path.join(work, 'key.pem');
  const cert = path.join(work, 'cert.pem');
  const made = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=smoke.test'], { stdio: 'ignore' });
  return made.status === 0 ? { key: fs.readFileSync(key), cert: fs.readFileSync(cert) } : null;
}

class Page {
  constructor(socket) {
    this.socket = socket;
    this.errors = [];
    this.waiting = new Map();
    this.nextId = 0;
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.id) { this.waiting.get(message.id)?.(message); this.waiting.delete(message.id); return; }
      if (message.method === 'Runtime.exceptionThrown') {
        const { exception, text } = message.params.exceptionDetails;
        this.errors.push(exception?.description || text);
      }
      if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
        this.errors.push(`console.error: ${message.params.args.map((a) => a.value ?? a.description).join(' ')}`);
      }
    };
  }
  static async attach(target) {
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('CDP connection failed')); });
    const page = new Page(socket);
    await page.send('Runtime.enable');
    return page;
  }
  send(method, params = {}) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error(`no answer to ${method}`)); }, 15000);
      this.waiting.set(id, (message) => {
        clearTimeout(timer);
        if (message.error) reject(new Error(`${method}: ${message.error.message}`)); else resolve(message.result);
      });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  }
  has(selector) { return this.eval(`Boolean(document.querySelector(${JSON.stringify(selector)}))`); }
  // The panel manager listens to mousedown, so a bare click() is not enough. Returns before React handles it.
  async click(selector) {
    await until(`element ${selector}`, () => this.has(selector));
    await this.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); setTimeout(() => {
      for (const type of ['mousedown', 'mouseup', 'click']) el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
    }, 0); })()`);
  }
  // Trusted input: counts as a user gesture in a web page
  async realClick(selector) {
    // Chromium drops input that arrives before the page's first paint
    await until('the first paint of the page', () => this.eval(`document.readyState === 'complete' && performance.getEntriesByName('first-contentful-paint').length > 0`));
    const point = await this.eval(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    for (const type of ['mousePressed', 'mouseReleased']) await this.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
  }
  async type(text) { for (const char of text) await this.send('Input.insertText', { text: char }); }
  async key(key, { shift = false } = {}) {
    const codes = { ArrowDown: 40, ArrowUp: 38, Enter: 13, Escape: 27, Delete: 46, Backspace: 8 };
    const event = { key, code: key, windowsVirtualKeyCode: codes[key], modifiers: shift ? 8 : 0 };
    await this.send('Input.dispatchKeyEvent', { type: key === 'Enter' ? 'keyDown' : 'rawKeyDown', ...event, ...(key === 'Enter' ? { text: '\r' } : {}) });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
  }
  escape() {
    return this.eval(`setTimeout(() => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true })), 0) && 0`);
  }
}

// ERR_ABORTED: the tab was sent elsewhere before its page had loaded. Electron logs it, nothing is wrong.
const INTERRUPTED_LOAD = /GUEST_VIEW_MANAGER_CALL': Error: (ERR_ABORTED )?\s*\(-3\) loading /;
let passed = 0;
const failures = [];
let ui = null;
async function step(name, run, { expectedErrors } = {}) {
  const before = ui?.errors.length || 0;
  try {
    const note = await run();
    const errors = ui ? ui.errors.slice(before).filter((e) => !INTERRUPTED_LOAD.test(e) && !expectedErrors?.test(e)) : [];
    if (errors.length) throw new Error(`errors in the UI:\n    ${errors.join('\n    ')}`);
    passed++;
    console.log(`  ok   ${name}${note ? ` (${note})` : ''}`);
  } catch (err) {
    failures.push(name);
    console.log(`  FAIL ${name}: ${err.message}`);
  }
}
function equal(actual, expected, what) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

let browser = null;
let browserExit = null;
let port = 0;
async function launch(env) {
  const probe = http.createServer();
  port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  browser = spawn(path.resolve(executable), [...(isLinux ? ['--ozone-platform=x11'] : []), `--remote-debugging-port=${port}`, ...extraArgs], { env, cwd: work, stdio: 'ignore', detached: isLinux });
  children.push(browser);
  browserExit = null;
  browser.once('exit', (code, signal) => { browserExit = { code, signal }; });
  const target = await until('the browser window', async () => {
    if (browserExit) throw new Error(`the browser exited at once: ${JSON.stringify(browserExit)}`);
    return (await targets()).find((t) => t.type === 'page' && t.url.startsWith('freedom-app://ui/index.html'));
  }, 60000);
  ui = await Page.attach(target);
  await until('the toolbar', () => ui.has('#browser-nav-toolbar'), 30000);
}
async function targets() {
  try { return await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch { return []; }
}
const webview = (url) => until(`a tab with ${url}`, async () => (await targets()).find((t) => t.type === 'webview' && t.url === url));
const tabCount = () => ui.eval(`document.querySelectorAll('#browser-tab-bar [id^="tab-close-"]').length`);
const addressBar = () => ui.eval(`document.getElementById('browser-omnibar-input').value`);
async function open(url) {
  await ui.eval(`(() => { const input = document.getElementById('browser-omnibar-input'); input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(url)});
    input.dispatchEvent(new Event('input', { bubbles: true })); setTimeout(() => input.form.requestSubmit(), 50); })()`);
}
async function quit() {
  // The browser may be gone before it answers this call, so only its exit and exit status count
  ui.eval('setTimeout(() => window.electronAPI.forceCloseApp(), 0) && 0').catch(() => {});
  await until('the browser to exit', () => browserExit, 20000);
  equal(browserExit, { code: 0, signal: null }, 'exit status');
}

function killTree() {
  for (const child of children.reverse()) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    if (!isLinux) { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); continue; }
    // Only descendants of the process started here, by exact PID
    const rows = execFileSync('ps', ['-eo', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map((row) => row.trim().split(/\s+/).map(Number));
    const tree = new Set([child.pid]);
    for (let size = 0; size !== tree.size;) { size = tree.size; for (const [pid, parent] of rows) if (tree.has(parent)) tree.add(pid); }
    for (const pid of tree) { try { process.kill(pid, 'SIGKILL'); } catch {} }
  }
}

async function main() {
  const env = await testEnvironment();
  const site = `http://127.0.0.1:${await listen(http.createServer(servePage))}`;
  const tls = selfSigned();
  const secureSite = tls && `https://127.0.0.1:${await listen(https.createServer(tls, servePage))}`;

  await step('the browser starts', () => launch(env));
  if (!ui) return;
  await step('main parts of the window are there', async () => {
    for (const id of ['browser-tab-bar', 'browser-sidebar', 'browser-omnibar-input', 'newtab-search']) equal(await ui.has(`#${id}`), true, id);
  });

  await step('read-only calls to the main process answer', async () => {
    const calls = {
      getSystemMetrics: '()', getDefaultDownloadDir: '()', isWindowMaximized: '()', isFullScreen: '()', getUserDataPath: '()',
      getUserDataInfo: '()', getHardwareAcceleration: '()', getRendererProcessLimit: '()', getWebviewsMemory: '([])',
      verifyDownloads: '([])', cancelDownload: '("none")', terminateProcess: '(0)', docxViewUrl: '("nothing")', setLanguage: '("en")',
      flushUiStorage: '()', cleanRam: '()', setDownloadSpeedLimit: '(0)', setBrowserMode: '("quality")', showItemInFolder: '("")', openFile: '("")',
      'updates.cancel': '()', 'sitePermissions.list': '()', 'sitePermissions.remove': '("https://none.test", "media")',
      'siteSettings.list': '()', 'siteSettings.get': '(0)', 'siteSettings.remove': '("none.test", "cookies")', 'blockedPopups.remove': '(0, "")',
      'extensions.list': '()', 'bookmarks.listSources': '()', 'bookmarks.importSource': '("none")', 'certificateError.info': '(0, "")',
      'certificateError.allow': '(0, "")', 'httpsOnly.info': '(0, "")', 'httpsOnly.allowHttp': '(0, "")', pictureInPicture: '(0)',
      startDownload: '({ url: "file:///nothing" })', setZoomFactor: '(0, 1)', cancelUserDataMove: '()', closePopups: '()', 'reader.check': '(0)', 'reader.open': '(0)', 'reader.close': '(0)',
    };
    const broken = await ui.eval(`Promise.all([${Object.entries(calls).map(([name, args]) => `(async () => { try { await window.electronAPI.${name}${args}; } catch (e) { return ${JSON.stringify(name)} + ': ' + e.message; } })()`).join(',')}]).then((all) => all.filter(Boolean))`);
    equal(broken, [], 'failed calls');
    const metrics = await ui.eval('window.electronAPI.getSystemMetrics().then((m) => ({ ram: m.stats.totalBrowserRamMb, processes: m.processes.length }))');
    if (!(metrics.ram > 0 && metrics.processes > 2)) throw new Error(`implausible metrics: ${JSON.stringify(metrics)}`);
    return `${Object.keys(calls).length} calls, ${metrics.ram} MB in ${metrics.processes} processes`;
  });

  await step('a web page opens from the address bar', async () => {
    await open(`${site}/one`);
    await webview(`${site}/one`);
    await until('its title on the tab', () => ui.eval(`document.getElementById('browser-tab-bar').textContent.includes('Page One')`));
  });
  await step('link, back, forward, reload', async () => {
    const page = await Page.attach(await webview(`${site}/one`));
    await page.realClick('#next');
    await webview(`${site}/two`);
    await until('the new address', async () => (await addressBar()).includes('/two'));
    await ui.click('#nav-btn-back');
    await webview(`${site}/one`);
    await ui.click('#nav-btn-forward');
    await webview(`${site}/two`);
    await page.eval('window.beforeReload = true');
    await ui.click('#nav-btn-reload');
    await until('a fresh page', async () => !(await page.eval('Boolean(window.beforeReload)').catch(() => true)));
    await ui.click('#nav-btn-back');
    await webview(`${site}/one`);
  });
  await step('protection scripts reach the page', async () => {
    const page = await Page.attach(await webview(`${site}/one`));
    equal(await page.eval('[typeof window.electronAPI, typeof window.require, screen.width === innerWidth || screen.width === outerWidth]'), ['undefined', 'undefined', true], 'page environment');
  });
  await step('a click on target=_blank opens a tab', async () => {
    const count = await tabCount();
    const page = await Page.attach(await webview(`${site}/one`));
    await page.realClick('#blank');
    await webview(`${site}/three`);
    await until('one more tab', async () => (await tabCount()) === count + 1);
  });
  await step('a pop-up without a click is blocked', async () => {
    await open(`${site}/popup`);
    await ui.click('#btn-blocked-popups');
    await until('the list of blocked pop-ups', () => ui.eval(`document.getElementById('blocked-popups')?.textContent.includes('/three')`));
    await ui.escape();
  });
  await step('a site rule is saved and removed', async () => {
    const rules = await ui.eval(`(async () => { const id = [...document.querySelectorAll('webview')].find((w) => w.getURL().endsWith('/popup')).getWebContentsId();
      const api = window.electronAPI.siteSettings; const set = await api.set(id, 'javascript', 'block'); const listed = (await api.list()).length; await api.remove(set.site, 'javascript'); return [set.rules.javascript, listed, (await api.list()).length]; })()`);
    equal(rules, ['block', 1, 0], 'rules');
  });
  const lines = () => ui.eval(`[...document.querySelectorAll('[data-omnibox-list] li')].map((li) => li.dataset.kind + ' ' + li.textContent)`);
  const startTyping = async (text) => {
    await ui.eval(`(() => { const input = document.getElementById('browser-omnibar-input'); input.focus(); input.select(); })()`);
    await ui.type(text);
  };
  await step('suggestions: visited site, open tab, history, command', async () => {
    const host = site.replace('http://', '');
    await startTyping('127.0');
    await until('the finished address', async () => (await addressBar()) === host);
    equal(await ui.eval(`(() => { const i = document.getElementById('browser-omnibar-input'); return i.value.slice(i.selectionStart, i.selectionEnd); })()`), host.slice(5), 'selected rest');
    await ui.key('Backspace');
    await until('only the typed part after Backspace', async () => (await addressBar()) === '127.0');
    await ui.key('Escape');
    await until('a closed list', async () => (await lines()).length === 0);

    await startTyping('Page Two');
    await until('a visited page in the list', async () => (await lines()).some((l) => l.startsWith('history Page Two')));
    await ui.key('ArrowDown');
    await until('its address in the bar', async () => (await addressBar()).endsWith('/two'));
    await ui.key('Delete', { shift: true });
    await until('the page gone from the list', async () => !(await lines()).some((l) => l.startsWith('history Page Two')));
    equal(await ui.eval(`JSON.parse(localStorage.getItem('freedom_browser_history_v1')).filter((h) => h.url.endsWith('/two')).length`), 0, 'visits left');

    await startTyping('yt cats');
    await until('the command', async () => JSON.stringify(await lines()) === JSON.stringify(['search catsSearch YouTube']));
    await startTyping('Page One');
    const count = await tabCount();
    await until('the open tab in the list', async () => (await lines())[1]?.startsWith('tab Page One'));
    await ui.key('ArrowDown');
    await ui.key('Enter');
    await until('the switch to that tab', async () => (await addressBar()).endsWith('/one'));
    equal(await tabCount(), count, 'tabs');
  });
  await step('a page with unsaved text is not lost without a question', async () => {
    await open(`${site}/edit`);
    const page = await Page.attach(await webview(`${site}/edit`));
    const text = () => page.eval(`document.getElementById('text')?.value`);
    const answer = async (id) => { await ui.click(id); await until('the question to close', async () => !(await ui.has('#leave-page-dialog'))); };
    await page.realClick('#text');
    await page.type('draft');
    const count = await tabCount();
    await page.realClick('#away');
    await until('a question about the link', () => ui.has('#leave-page-dialog'));
    await answer('#leave-page-stay');
    for (const button of ['#nav-btn-reload', '#nav-btn-back']) {
      await ui.click(button);
      await until(`a question after ${button}`, () => ui.has('#leave-page-dialog'));
      await answer('#leave-page-stay');
    }
    await open(`${site}/one`);
    await until('a question about a new address', () => ui.has('#leave-page-dialog'));
    await answer('#leave-page-stay');
    const closeActive = `setTimeout(() => document.querySelector('#browser-tab-bar [data-tab-active="true"] [id^="tab-close-"]').click(), 0) && 0`;
    await ui.eval(closeActive);
    await until('a question about closing', () => ui.has('#leave-page-dialog'));
    await answer('#leave-page-stay');
    await ui.eval('setTimeout(() => window.electronAPI.closeWindow?.(), 0) && 0');
    if (await ui.eval('Boolean(window.electronAPI.closeWindow)')) {
      await until('a question about the window', () => ui.has('#leave-page-dialog'));
      await answer('#leave-page-stay');
    }
    equal([await text(), await tabCount()], ['draft', count], 'text and tabs after staying');
    await page.realClick('#away');
    await until('the question again', () => ui.has('#leave-page-dialog'));
    await answer('#leave-page-leave');
    await webview(`${site}/two`);
  });
  await step('a site login: refused, accepted, not asked twice', async () => {
    const fill = async (password) => {
      await until('the login dialog', () => ui.has('#http-auth-dialog'));
      for (const [id, value] of [['username', 'user'], ['password', password]]) {
        await ui.eval(`document.getElementById('http-auth-${id}').focus()`);
        await ui.type(value);
      }
      const before = await ui.eval(`(window.smokeDialog = document.getElementById('http-auth-dialog'), 0)`);
      await ui.click('#http-auth-submit');
      await until('the dialog to go', () => ui.eval('!window.smokeDialog.isConnected'));
      return before;
    };
    await open(`${site}/secret`);
    await fill('wrong');
    await until('the refusal', () => ui.has('#http-auth-retry'));
    equal(await ui.has('#http-auth-insecure'), true, 'warning about http');
    await fill('пароль');
    const page = await Page.attach(await webview(`${site}/secret`));
    await until('the page behind the login', async () => (await page.eval('document.title').catch(() => '')) === 'Secret Page');
    await page.eval('window.beforeReload = true');
    await ui.click('#nav-btn-reload');
    await until('a fresh page', async () => !(await page.eval('Boolean(window.beforeReload)').catch(() => true)));
    equal([await page.eval('document.title'), await ui.has('#http-auth-dialog')], ['Secret Page', false], 'after a reload');
  }, { expectedErrors: /401/ });
  await step('a search engine is added in Settings and works as a command', async () => {
    const nav = '#freedom-settings-dialog button[class*="text-left text-xs"]';
    await ui.click('#sidebar-settings');
    await until('the settings dialog', () => ui.has('#freedom-settings-dialog'));
    await ui.eval(`setTimeout(() => document.querySelectorAll('${nav}')[1].click(), 0) && 0`);
    await ui.click('#search-engine-add');
    const put = async (id, value) => { await until(id, () => ui.has(id)); await ui.eval(`(() => { const i = document.querySelector('${id}'); i.focus(); i.select(); })()`); await ui.type(value); };
    await put('#search-engine-name', 'Smoke');
    await put('#search-engine-keyword', 'yt');
    await put('#search-engine-url', `${site}/two?q=%s`);
    await ui.click('#search-engine-save');
    await until('a taken command refused', () => ui.has('#search-engine-problem'));
    await put('#search-engine-keyword', 'sm');
    await ui.click('#search-engine-save');
    await until('the new engine', () => ui.eval(`document.getElementById('search-engine-list').textContent.includes('Smoke')`));
    await ui.click('#freedom-settings-dialog button');
    await until('settings to close', async () => !(await ui.has('#freedom-settings-dialog')));
    await open('sm two words');
    await webview(`${site}/two?q=two%20words`);
  });
  await step('reader view: offered on an article, safe, adjustable, and back', async () => {
    equal(await ui.has('#btn-reader'), false, 'button on a page without an article');
    await open(`${site}/article`);
    await ui.click('#btn-reader');
    const target = await until('the reader view', async () => (await targets()).find((t) => t.type === 'webview' && t.url.startsWith('freedom-reader://view/')));
    const page = await Page.attach(target);
    const view = await until('the article', () => page.eval(`document.readyState === 'complete' && document.querySelector('article') && ({
      text: document.body.innerText, scripts: document.scripts.length, handlers: document.querySelectorAll('[onerror]').length, ran: String(window.pwned || window.pageScript),
      links: [...document.querySelectorAll('article a')].map((a) => a.getAttribute('href')), background: getComputedStyle(document.body).backgroundColor })`).catch(() => null));
    if (!view.text.includes('Reader text goes on') || /menu entry|advert block/.test(view.text)) throw new Error(`wrong text: ${view.text.slice(0, 200)}`);
    equal([view.scripts, view.handlers, view.ran], [0, 0, 'undefined'], 'scripts in the view');
    equal(view.links, [`${site}/two`], 'links');
    equal(await addressBar(), `${site}/article`, 'address bar');
    await ui.click('#btn-reader-prefs');
    await ui.click('#reader-theme-sepia');
    await ui.click('#reader-size-up');
    await until('the new look', () => page.eval(`getComputedStyle(document.body).backgroundColor === 'rgb(245, 236, 217)' && getComputedStyle(document.body).fontSize === '20px'`));
    await ui.escape();
    await page.eval('location.reload()').catch(() => {});
    await until('the same look after a reload', () => page.eval(`document.readyState === 'complete' && getComputedStyle(document.body).fontSize === '20px' && document.documentElement.dataset.theme === 'sepia'`).catch(() => false));
    await ui.click('#btn-reader');
    await webview(`${site}/article`);
    equal(await ui.eval(`JSON.parse(localStorage.getItem('freedom_browser_history_v1')).filter((h) => h.url.startsWith('freedom-reader')).length`), 0, 'reader addresses in the history');
    // A view whose article is gone leads to the original
    await open(`freedom-reader://view/?src=${encodeURIComponent(`${site}/two?gone`)}&t=0`);
    await webview(`${site}/two?gone`);
  });
  await step('tab search finds open and closed tabs', async () => {
    const rows = () => ui.eval(`[...document.querySelectorAll('#tab-search-list [role="option"]')].map((r) => r.textContent)`);
    const key = `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'A', code: 'KeyA', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }))`;
    await ui.click('#btn-new-tab');
    await until('the new tab page', () => ui.has('#newtab-search'));
    await open(`${site}/three?search`);
    await webview(`${site}/three?search`);
    await until('its title', () => ui.eval(`document.querySelector('#browser-tab-bar [data-tab-active="true"]').textContent.includes('Page Three')`));
    const count = await tabCount();
    await ui.eval(`setTimeout(() => document.querySelector('#browser-tab-bar [data-tab-active="true"] [id^="tab-close-"]').click(), 0) && 0`);
    await until('one tab less', async () => (await tabCount()) === count - 1);
    await ui.eval(`setTimeout(() => ${key}, 0) && 0`);
    await until('the search box', () => ui.eval(`document.activeElement?.id === 'tab-search-input'`));
    await ui.type('three?search');
    await until('only the closed tab', async () => { const r = await rows(); return r.length === 1 && r[0].startsWith('Page Three'); });
    await ui.key('Enter');
    await webview(`${site}/three?search`);
    await until('the tab back', async () => (await tabCount()) === count && !(await ui.has('#tab-search')));
    await ui.click('#btn-tab-search');
    await until('the list', async () => (await rows()).length >= count);
    await ui.type('two?gone');
    await until('the open tab', async () => (await rows()).length === 1);
    await ui.key('Enter');
    await until('the switch', async () => (await addressBar()).endsWith('/two?gone'));
    equal(await tabCount(), count, 'tabs');
  });
  // The menu of a tab or group: a right click, then a click on an item
  const menuClick = async (target, item) => {
    await until(`element ${target}`, () => ui.has(target));
    await ui.eval(`setTimeout(() => document.querySelector(${JSON.stringify(target)}).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 30 })), 0) && 0`);
    await ui.click(item);
  };
  const strip = () => ui.eval(`[...document.querySelectorAll('#browser-tab-bar [id^="tab-tab-"]')].map((t) => ({ id: t.id, pinned: Boolean(t.dataset.pinned), title: t.title, width: t.offsetWidth }))`);
  await step('a tab is pinned: first, icon only, kept by "close other tabs"', async () => {
    for (const page of ['one?pin', 'two?other']) {
      await ui.click('#btn-new-tab');
      await until('the new tab page', () => ui.has('#newtab-search'));
      await open(`${site}/${page}`);
      await webview(`${site}/${page}`);
    }
    const tab = await until('the tab to pin', async () => (await strip()).find((t) => t.title.includes('one?pin')));
    await menuClick(`#${tab.id}`, '#tab-menu-pin');
    await until('it to be first', async () => { const [first, second] = await strip(); return first.id === tab.id && first.pinned && first.width < 50 && !second.pinned; });
    equal(await ui.has(`#${tab.id.replace('tab-', 'tab-close-')}`), false, 'close button on a pinned tab');
    await until('it to be stored', () => ui.eval(`(localStorage.getItem('freedom_pinned_tabs_v1') || '').includes('one?pin')`));
    const other = (await strip()).find((t) => t.title.includes('two?other'));
    await ui.eval(`setTimeout(() => document.querySelector('#${other.id}').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 30 })), 0) && 0`);
    await until('the tab menu', () => ui.has('#tab-context-menu'));
    await ui.eval(`(() => { const b = [...document.querySelectorAll('#tab-context-menu button')].find((x) => x.textContent === 'Close Other Tabs'); setTimeout(() => b.click(), 0); })()`);
    await until('only the pinned tab and this one', async () => JSON.stringify((await strip()).map((t) => t.id)) === JSON.stringify([tab.id, other.id]));
  });
  await step('a tab group is saved as a bookmark folder', async () => {
    const tab = (await strip()).find((t) => !t.pinned);
    await menuClick(`#${tab.id}`, '#tab-menu-new-group');
    await until('the name field', () => ui.eval(`document.activeElement?.id === 'tab-group-name'`));
    await ui.type('Smoke');
    await ui.click('#group-menu-save');
    const stored = () => ui.eval(`(() => { const f = JSON.parse(localStorage.getItem('freedom_browser_bookmark_folders_v1') || '[]').filter((x) => x.name === 'Smoke'); const b = JSON.parse(localStorage.getItem('freedom_browser_bookmarks_v1') || '[]').filter((x) => x.folderId === f[0]?.id); return [f.length, f[0]?.parentId, Boolean(f[0]?.color), b.map((x) => x.url)]; })()`);
    const expected = [1, 'bar', true, [`${site}/two?other`]];
    await until('the folder', async () => JSON.stringify(await stored()) === JSON.stringify(expected));
    await until('it on the bookmarks bar', () => ui.eval(`document.getElementById('freedom-bookmarks-bar')?.textContent.includes('Smoke')`));
    await menuClick('#browser-tab-bar [id^="tab-group-"]', '#group-menu-save');
    await until('the notice', () => ui.eval(`document.body.textContent.includes('Everything is already in')`));
    equal(await stored(), expected, 'saved again');
  });
  await step('a file downloads', async () => {
    await ui.click('#btn-new-tab');
    await until('the new tab page', () => ui.has('#newtab-search'));
    await open(`${site}/one?download`);
    const page = await Page.attach(await webview(`${site}/one?download`));
    await page.realClick('#file');
    if (isLinux) await until('the saved file', () => fs.existsSync(path.join(downloads, 'hello.txt')) && fs.readFileSync(path.join(downloads, 'hello.txt'), 'utf8') === 'hello from the smoke test');
    await until('the finished download in the list', () => ui.eval(`JSON.parse(localStorage.getItem('freedom_browser_downloads_v2') || '[]').some((d) => d.filename.startsWith('hello') && d.state === 'completed')`));
  });
  if (secureSite) {
    await step('a bad certificate shows the warning page and can be passed', async () => {
      await open(`${secureSite}/two`);
      await ui.click('#error-cert-advanced');
      await ui.click('#error-cert-proceed');
      const page = await Page.attach(await webview(`${secureSite}/two`));
      await until('the page behind the warning', async () => (await page.eval('document.title')) === 'Page Two');
    }, { expectedErrors: /ERR_CERT_AUTHORITY_INVALID/ });
  } else console.log('  skip bad certificate (no openssl)');

  await step('panels open one at a time and close on Esc', async () => {
    const ids = [...new Set(await ui.eval(`[...document.querySelectorAll('#browser-nav-toolbar [data-panel-toggle], #browser-tab-bar [data-panel-toggle], #browser-sidebar [data-panel-toggle]')].filter((b) => b.offsetParent).map((b) => b.dataset.panelToggle)`))];
    if (ids.length < 6) throw new Error(`too few panel buttons: ${ids}`);
    const shown = () => ui.eval(`[...document.querySelectorAll('[data-panel]')].map((p) => p.dataset.panel)`);
    for (const id of ids) {
      await ui.click(`:is(#browser-nav-toolbar, #browser-tab-bar, #browser-sidebar) [data-panel-toggle="${id}"]`);
      await until(`only the panel "${id}"`, async () => JSON.stringify(await shown()) === JSON.stringify([id]), 5000)
        .catch(async (err) => { throw new Error(`${err.message}; open now: ${JSON.stringify(await shown())}`); });
    }
    await ui.escape();
    await until('no open panels', async () => (await shown()).length === 0);
    return ids.join(', ');
  });
  await step('every settings section opens', async () => {
    await ui.click('#sidebar-settings');
    await until('the settings dialog', () => ui.has('#freedom-settings-dialog'));
    const nav = '#freedom-settings-dialog button[class*="text-left text-xs"]';
    const count = await ui.eval(`document.querySelectorAll('${nav}').length`);
    if (count < 7) throw new Error(`only ${count} sections`);
    for (let i = 0; i < count; i++) {
      await ui.eval(`setTimeout(() => document.querySelectorAll('${nav}')[${i}].click(), 0) && 0`);
      await until(`section ${i + 1}`, () => ui.eval(`document.querySelectorAll('${nav}')[${i}].getAttribute('aria-current') === 'page'`));
    }
    await ui.click('#freedom-settings-dialog button');
    await until('settings to close', async () => !(await ui.has('#freedom-settings-dialog')));
    return `${count} sections`;
  });
  const menuItem = async (label) => {
    await ui.click('#btn-main-menu');
    await until('the menu', () => ui.has('[data-panel="menu"]'));
    await ui.eval(`(() => { const item = [...document.querySelectorAll('[data-panel="menu"] button')].find((b) => ${label}.test(b.textContent)); if (!item) throw new Error('no menu item ' + ${label}); setTimeout(() => item.click(), 0); })()`);
  };
  await step('task manager, about and the memory page open', async () => {
    await menuItem('/Task Manager/i');
    await until('the task manager', () => ui.has('#freedom-task-manager-dialog'));
    await until('its process list', () => ui.eval(`/\\d+(\\.\\d+)? ?MB/.test(document.getElementById('freedom-task-manager-dialog').textContent)`));
    await ui.click('#freedom-task-manager-dialog button:has(svg.lucide-x)');
    await until('the task manager to close', async () => !(await ui.has('#freedom-task-manager-dialog')));
    await menuItem('/About/i');
    await until('the about dialog', () => ui.has('#freedom-about-dialog'));
    await ui.click('#freedom-about-dialog button:has(svg.lucide-x)');
    await until('the about dialog to close', async () => !(await ui.has('#freedom-about-dialog')));
    await ui.click('#btn-new-tab');
    await open('freedom://memory');
    await until('the memory page', () => ui.has('#freedom-memory-diagnostics-page'));
  });
  await step('a private tab uses its own profile', async () => {
    await ui.click('#btn-main-menu');
    await ui.click('#menu-new-private-tab');
    await until('the private tab page', () => ui.has('#incognito-banner'));
    await open(`${site}/two?private`);
    await webview(`${site}/two?private`);
    const partition = await ui.eval(`[...document.querySelectorAll('webview')].find((w) => w.src.includes('?private') || w.getURL().includes('?private')).partition`);
    if (!/^freedom-incognito-/.test(partition)) throw new Error(`partition is "${partition}"`);
  });
  await step('a speed-limited download from a private tab is saved but not remembered', async () => {
    await ui.eval('window.electronAPI.setDownloadSpeedLimit(64)');
    await open(`${site}/one?limited`);
    const page = await Page.attach(await webview(`${site}/one?limited`));
    const seen = ui.eval(`new Promise((resolve, reject) => { const off = window.electronAPI.on('download-completed', (d) => { off(); resolve([d.state, d.isPrivate]); }); setTimeout(() => reject(new Error('no download')), 12000); })`);
    await page.realClick('#file');
    equal(await seen, ['completed', true], 'download');
    // Chromium keeps a temporary .org.chromium.* file here for a moment; anything that stays is a failure
    if (isLinux) await until('exactly the two saved files', () => fs.readdirSync(downloads).sort().join('|') === 'hello (1).txt|hello.txt');
    await ui.eval('window.electronAPI.setDownloadSpeedLimit(0)');
  });
  await step('closing a tab removes it', async () => {
    await ui.click('#btn-new-tab');
    await until('the new tab page', () => ui.has('#newtab-search'));
    const count = await tabCount();
    await ui.eval(`setTimeout(() => [...document.querySelectorAll('#browser-tab-bar [id^="tab-close-"]')].at(-1).click(), 0) && 0`);
    await until('one tab less', async () => (await tabCount()) === count - 1);
  });
  await step('private tabs closed in bulk are not remembered', async () => {
    // Two private tabs are open; "close other tabs" on the pinned one takes them
    const pinned = (await strip()).find((t) => t.pinned);
    await ui.eval(`setTimeout(() => document.querySelector('#${pinned.id}').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 30 })), 0) && 0`);
    await until('the tab menu', () => ui.has('#tab-context-menu'));
    const before = (await strip()).some((t) => t.title.includes('Incognito') || /\?(private|limited)/.test(t.title));
    await ui.eval(`(() => { const b = [...document.querySelectorAll('#tab-context-menu button')].find((x) => x.textContent === 'Close Other Tabs'); setTimeout(() => b.click(), 0); })()`);
    await until('only the pinned tab', async () => (await strip()).length === 1);
    const remembered = await ui.eval(`JSON.parse(localStorage.getItem('freedom_browser_closed_tabs_v1') || '[]').map((t) => t.url)`);
    if (!before) throw new Error('there was no private tab to close');
    if (remembered.some((u) => /\?(private|limited)/.test(u))) throw new Error(`remembered: ${remembered.join(', ')}`);
  });
  await step('the browser closes cleanly', quit);
  await step('it starts again with the same profile', async () => {
    await launch(env);
    equal(await ui.eval(`JSON.parse(localStorage.getItem('freedom_browser_downloads_v2') || '[]').length`), 1, 'remembered downloads');
    const tabs = await strip();
    equal(tabs.map((t) => [t.pinned, t.title.includes('one?pin')]), [[true, true], [false, false]], 'the pinned tab and a new one');
    await quit();
  });
}

const watchdog = setTimeout(() => { console.error('Smoke test: overall timeout'); killTree(); process.exit(1); }, 420000);
try {
  await main();
} catch (err) {
  failures.push(err.message);
  console.error(err);
} finally {
  clearTimeout(watchdog);
  killTree();
  for (const server of servers) { server.closeAllConnections?.(); server.close(); }
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(failures.length ? `\nFAILED: ${failures.length} (${failures.join('; ')}), passed: ${passed}` : `\nAll ${passed} checks passed`);
process.exit(failures.length ? 1 : 0);
