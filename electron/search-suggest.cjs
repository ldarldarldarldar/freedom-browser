// Freedom Browser - suggestions of the search engine for the address bar. Off by default (Settings → Search), never
// used in incognito. Asked from the main process in a session of its own: no cookies, no cache, nothing kept.
const { session } = require('electron');
const { handleUi } = require('./context.cjs');

const TIMEOUT_MS = 3000;
const MAX_BYTES = 256 * 1024;
let current = null;

/** The OpenSearch format every engine answers in: [query, [suggestion, ...], ...] */
function parseSuggestions(text) {
  try {
    const data = JSON.parse(text);
    if (!Array.isArray(data?.[1])) return [];
    return data[1].filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim().slice(0, 200)).slice(0, 8);
  } catch {
    return [];
  }
}

handleUi('search_suggest', async (event, template, query) => {
  current?.abort();
  if (typeof template !== 'string' || !/^https:\/\/[^/]+\/.*%s/.test(template) || typeof query !== 'string' || !query.trim()) return [];
  const abort = new AbortController();
  current = abort;
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const ses = session.fromPartition('freedom-search-suggest', { cache: false });
    // Replacer function: "$&" in the query is text, not a pattern
    const response = await ses.fetch(template.replace('%s', () => encodeURIComponent(query.slice(0, 200))), { credentials: 'omit', signal: abort.signal });
    if (!response.ok) return [];
    const text = await response.text();
    return text.length > MAX_BYTES ? [] : parseSuggestions(text);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
    if (current === abort) current = null;
  }
});

module.exports = { parseSuggestions };
