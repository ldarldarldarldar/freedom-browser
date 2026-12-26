// Freedom Browser - reader view: the article of a page without its menus, ads and scripts.
// Mozilla's Readability finds the article inside the page, in a JavaScript world of its own. The result is rebuilt
// from a short list of allowed tags and shown at freedom-reader://view/?src=<address>&t=<token>: no scripts (CSP),
// no frames, only images from the web. Articles live in memory, with their tab; a view whose article is gone
// (tab restored, browser restarted) goes back to the original page.
const { webContents } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const { tabContents } = require('./contents.cjs');
const { state, handleUi, withTimeout } = require('./context.cjs');

const READER_SCHEME = 'freedom-reader'; // registered in main.cjs
const WORLD_ID = 1001; // 0 is the page itself, 999 our preload
const CHECK_TIMEOUT_MS = 3000;
const PARSE_TIMEOUT_MS = 15000;
const MAX_HTML = 8 * 1024 * 1024;
const MAX_PER_TAB = 20;

const STRINGS = {
  en: { minutes: (n) => `${n} min read`, gone: 'Opening the original page…' },
  ru: { minutes: (n) => `${n} мин чтения`, gone: 'Открываем исходную страницу…' },
};

// ---- Appearance ----
const CHOICES = { font: ['sans', 'serif'], width: ['narrow', 'medium', 'wide'], theme: ['light', 'sepia', 'dark'] };
const SIZE = { min: 14, max: 30 };
let prefs = { font: 'sans', size: 19, width: 'medium', theme: 'dark' };

function cleanPrefs(value) {
  const next = { ...prefs };
  for (const [key, allowed] of Object.entries(CHOICES)) if (allowed.includes(value?.[key])) next[key] = value[key];
  if (Number.isFinite(value?.size)) next.size = Math.min(SIZE.max, Math.max(SIZE.min, Math.round(value.size)));
  return next;
}

const STYLE = `
:root { --bg: #fff; --ink: #1f2328; --muted: #656d76; --line: #d8dee4; --soft: #f3f4f6; --link: #0b57d0; color-scheme: light; }
:root[data-theme="sepia"] { --bg: #f5ecd9; --ink: #433422; --muted: #7a664c; --line: #ddcdb0; --soft: #ebdfc6; --link: #8a4b12; }
:root[data-theme="dark"] { --bg: #16181b; --ink: #d9dce0; --muted: #959ba3; --line: #30343a; --soft: #21252a; --link: #8ab4f8; color-scheme: dark; }
* { box-sizing: border-box; }
html, body { margin: 0; background: var(--bg); color: var(--ink); }
body { font: var(--size)/1.65 "Inter", "Segoe UI", system-ui, -apple-system, Roboto, "Noto Sans", sans-serif; overflow-wrap: break-word; }
:root[data-font="serif"] body { font-family: "Source Serif 4", "PT Serif", Charter, Georgia, "Noto Serif", "Liberation Serif", serif; }
main { max-width: 42em; margin: 0 auto; padding: 3em 1.4em 5em; }
:root[data-width="narrow"] main { max-width: 32em; }
:root[data-width="wide"] main { max-width: 58em; }
header { margin-bottom: 2em; padding-bottom: 1.2em; border-bottom: 1px solid var(--line); }
header h1 { font-size: 1.75em; line-height: 1.25; margin: .3em 0 .5em; }
header .site, header .meta { font-size: .78em; color: var(--muted); }
header .site a { color: inherit; text-decoration: none; } header .site a:hover { text-decoration: underline; }
h1, h2, h3, h4, h5, h6 { line-height: 1.3; margin: 1.6em 0 .5em; } h1 { font-size: 1.5em; } h2 { font-size: 1.35em; } h3 { font-size: 1.15em; } h4, h5, h6 { font-size: 1em; }
p, ul, ol, dl, pre, blockquote, figure, table { margin: 0 0 1.1em; }
a[href] { color: var(--link); text-underline-offset: .15em; }
img { max-width: 100%; height: auto; border-radius: 4px; } figure > img, p > img:only-child { display: block; margin: 0 auto; }
figcaption { margin-top: .5em; font-size: .8em; color: var(--muted); text-align: center; }
blockquote { padding: .1em 0 .1em 1em; border-left: 3px solid var(--line); color: var(--muted); }
pre, code, kbd, samp { font-family: "JetBrains Mono", "Cascadia Code", Consolas, "DejaVu Sans Mono", monospace; font-size: .86em; }
code, kbd, samp { padding: .1em .3em; border-radius: 4px; background: var(--soft); } pre { padding: 1em; overflow-x: auto; border-radius: 6px; background: var(--soft); } pre code { padding: 0; background: none; font-size: 1em; }
table { display: block; overflow-x: auto; border-collapse: collapse; font-size: .9em; } td, th { padding: .4em .7em; border: 1px solid var(--line); text-align: start; vertical-align: top; }
hr { border: 0; border-top: 1px solid var(--line); margin: 2em 0; }
@media print { :root:root { --bg: #fff; --ink: #000; --muted: #444; --line: #bbb; --soft: #f3f3f3; --link: #000; } main:not(#_) { max-width: none; padding: 0; } }
`;

// ---- Inside the page ----
// Runs with Readability in the isolated world. Everything it returns is treated as untrusted text by the caller,
// except html, which is built here from allowed tags and is also held by the CSP of the view.
function extractArticle(Readability) {
  const KEEP = new Set(('a abbr article b blockquote br caption cite code dd del details dfn div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 hr i img ins kbd li mark '
    + 'ol p pre q s samp section small span strong sub summary sup table tbody td tfoot th thead time tr u ul var').split(' '));
  const DROP = new Set('script style noscript template svg canvas form input button select textarea object embed link meta base title head'.split(' '));
  const VOID = new Set(['br', 'hr', 'img']);
  const text = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const address = (value, allowed) => {
    try {
      const url = new URL(value, document.baseURI);
      return allowed.test(url.protocol) ? url.href : '';
    } catch { return ''; }
  };
  // The sharpest version up to 1600 px wide; src alone is often a tiny placeholder
  const imageAddress = (img) => {
    const sets = [img.getAttribute('srcset'), ...[...(img.closest('picture')?.querySelectorAll('source') || [])].map((s) => s.getAttribute('srcset'))];
    let best = { url: '', width: 0 };
    for (const set of sets) {
      for (const [, url, width] of String(set || '').matchAll(/(\S+)\s+(\d+)w\s*(?:,|$)/g)) {
        if (Number(width) <= 1600 && Number(width) > best.width) best = { url, width: Number(width) };
      }
    }
    const src = img.getAttribute('src') || '';
    const first = sets.find(Boolean)?.trim().split(/\s+/)[0].replace(/,$/, '') || '';
    return address(best.url || (src && !src.startsWith('data:') ? src : first || src), /^(https?|data):$/);
  };
  const out = [];
  const write = (node) => {
    if (node.nodeType === 3) { out.push(text(node.data)); return; }
    if (node.nodeType !== 1) return;
    const tag = node.localName;
    if (DROP.has(tag)) return;
    if (tag === 'iframe' || tag === 'video' || tag === 'audio') {
      const url = address(node.getAttribute('src') || node.querySelector?.('source')?.getAttribute('src') || 'about:blank', /^https?:$/);
      if (url) out.push(`<p><a href="${text(url)}">▶ ${text(new URL(url).hostname)}</a></p>`);
      return;
    }
    const keep = KEEP.has(tag);
    if (keep) {
      const attributes = [];
      const add = (name, value) => { if (value) attributes.push(` ${name}="${text(value)}"`); };
      if (tag === 'a') {
        const href = node.getAttribute('href') || '';
        add('href', href.startsWith('#') ? href : address(href || 'about:blank', /^(https?|mailto):$/));
      }
      if (tag === 'img') {
        const src = imageAddress(node);
        if (!src) return;
        add('src', src);
        attributes.push(` alt="${text(node.getAttribute('alt') || '')}" loading="lazy"`);
      }
      for (const name of ['colspan', 'rowspan', 'start']) if (/^\d{1,4}$/.test(node.getAttribute(name) || '')) add(name, node.getAttribute(name));
      for (const name of ['id', 'dir', 'lang']) add(name, node.getAttribute(name));
      out.push(`<${tag}${attributes.join('')}>`);
    }
    if (VOID.has(tag)) return;
    for (const child of node.childNodes) write(child);
    if (keep) out.push(`</${tag}>`);
  };

  const article = new Readability(document.cloneNode(true), { serializer: (element) => element, maxElemsToParse: 150000 }).parse();
  if (!article?.content || (article.textContent || '').trim().length < 100) return null;
  write(article.content);
  const icon = document.querySelector('link[rel~="icon" i]')?.href || `${location.origin}/favicon.ico`;
  return {
    html: out.join(''),
    title: article.title || document.title,
    byline: article.byline || '',
    siteName: article.siteName || '',
    published: article.publishedTime || '',
    lang: article.lang || document.documentElement.lang || '',
    dir: article.dir || '',
    icon: address(icon, /^https?:$/),
    words: (article.textContent.match(/[\p{L}\p{N}]+/gu) || []).length,
  };
}

const library = {};
const source = (name) => (library[name] ??= fs.readFileSync(require.resolve(`@mozilla/readability/${name}.js`), 'utf8'));
const runInPage = (contents, code) => contents.executeJavaScriptInIsolatedWorld(WORLD_ID, [{ code }]);
const isWeb = (address) => /^https?:\/\//i.test(address);

// ---- The view ----
const articles = new Map(); // token -> { ownerId, src, ...article }

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** The original address of a reader view, or null */
function sourceOfReaderUrl(value) {
  try {
    const u = new URL(value);
    const src = u.protocol === `${READER_SCHEME}:` && u.host === 'view' ? u.searchParams.get('src') : null;
    return src && isWeb(src) ? src : null;
  } catch {
    return null;
  }
}

const short = (value, max = 300) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);

function viewPage(article, nonce) {
  const strings = STRINGS[state.language] || STRINGS.en;
  const date = new Date(article.published || NaN);
  const meta = [
    short(article.byline),
    Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(state.language === 'ru' ? 'ru-RU' : 'en-US', { day: 'numeric', month: 'long', year: 'numeric' }),
    strings.minutes(Math.max(1, Math.round((Number(article.words) || 0) / 200))),
  ].filter(Boolean).map(escapeHtml).join(' · ');
  const lang = /^[\w-]{2,20}$/.test(article.lang) ? ` lang="${article.lang}"` : '';
  const dir = /^(rtl|ltr)$/.test(article.dir) ? ` dir="${article.dir}"` : '';
  const site = short(article.siteName, 80) || new URL(article.src).hostname.replace(/^www\./, '');
  return `<!doctype html><html${lang}${dir} data-theme="${prefs.theme}" data-font="${prefs.font}" data-width="${prefs.width}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(short(article.title) || site)}</title>
${isWeb(article.icon) ? `<link rel="icon" href="${escapeHtml(article.icon)}">` : ''}<style nonce="${nonce}">:root { --size: ${prefs.size}px; }${STYLE}</style></head>
<body><main><header><div class="site"><a href="${escapeHtml(article.src)}">${escapeHtml(site)}</a></div><h1>${escapeHtml(short(article.title))}</h1><div class="meta">${meta}</div></header>
<article>${article.html}</article></main></body></html>`;
}

function respond(html, nonce) {
  return new Response(html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': `default-src 'none'; img-src http: https: data:; style-src 'nonce-${nonce}'; script-src 'none'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'`,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cache-control': 'no-store',
    },
  });
}

const served = new WeakSet();
function serveReader(ses) {
  if (served.has(ses)) return;
  served.add(ses);
  ses.protocol.handle(READER_SCHEME, (request) => {
    const src = sourceOfReaderUrl(request.url);
    if (!src) return new Response('Not found', { status: 404 });
    const nonce = crypto.randomBytes(16).toString('base64');
    const article = articles.get(new URL(request.url).searchParams.get('t') || '');
    if (article?.src === src) return respond(viewPage(article, nonce), nonce);
    const gone = (STRINGS[state.language] || STRINGS.en).gone;
    return respond(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${escapeHtml(src)}"><title>${escapeHtml(new URL(src).hostname)}</title><p>${escapeHtml(gone)}</p>`, nonce);
  });
}

function forgetReaderOwner(ownerId) {
  for (const [token, article] of articles) if (article.ownerId === ownerId) articles.delete(token);
}

// ---- Calls of the UI ----
// Does the page look like an article? Front pages never do, whatever is on them.
handleUi('reader_check', async (event, webContentsId) => {
  const contents = tabContents(webContentsId);
  if (!contents || !isWeb(contents.getURL()) || new URL(contents.getURL()).pathname === '/') return false;
  const code = `(() => { ${source('Readability-readerable')}\nreturn isProbablyReaderable(document); })()`;
  return (await withTimeout(runInPage(contents, code).catch(() => false), CHECK_TIMEOUT_MS)) === true;
});

// The address of the reader view for the page in this tab, or null when no article was found
handleUi('reader_open', async (event, webContentsId) => {
  const contents = tabContents(webContentsId);
  const src = contents?.getURL() || '';
  if (!isWeb(src)) return null;
  const code = `(() => { ${source('Readability')}\nreturn (${extractArticle})(Readability); })()`;
  const article = await withTimeout(runInPage(contents, code).catch((err) => { console.warn('[reader]', err.message); return null; }), PARSE_TIMEOUT_MS);
  if (!article || typeof article.html !== 'string' || article.html.length > MAX_HTML || contents.isDestroyed() || contents.getURL() !== src) return null;
  const token = crypto.randomBytes(16).toString('hex');
  articles.set(token, { ...article, src, ownerId: contents.id });
  const own = [...articles].filter(([, a]) => a.ownerId === contents.id);
  for (const [old] of own.slice(0, -MAX_PER_TAB)) articles.delete(old);
  return `${READER_SCHEME}://view/?${new URLSearchParams({ src, t: token })}`;
});

// Back to the page the view was made from: through the tab's history when it is there, which keeps the scroll position
handleUi('reader_close', (event, webContentsId) => {
  const contents = tabContents(webContentsId);
  const src = contents && sourceOfReaderUrl(contents.getURL());
  if (!src) return false;
  const history = contents.navigationHistory;
  let index = history.getActiveIndex() - 1;
  while (index >= 0 && sourceOfReaderUrl(history.getEntryAtIndex(index).url) === src) index--;
  if (index >= 0 && history.getEntryAtIndex(index).url === src) history.goToIndex(index);
  else contents.loadURL(src).catch(() => {});
  return true;
});

handleUi('reader_set_prefs', (event, value) => {
  prefs = cleanPrefs(value);
  const apply = `(() => { const root = document.documentElement; Object.assign(root.dataset, ${JSON.stringify({ theme: prefs.theme, font: prefs.font, width: prefs.width })}); root.style.setProperty('--size', '${prefs.size}px'); })()`;
  for (const contents of webContents.getAllWebContents()) {
    if (!contents.isDestroyed() && contents.getType() === 'webview' && sourceOfReaderUrl(contents.getURL())) runInPage(contents, apply).catch(() => {});
  }
  return true;
});

module.exports = { serveReader, forgetReaderOwner };
