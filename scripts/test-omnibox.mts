// Search commands and address bar suggestions: run with `npm run test:omnibox`.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { SEARCH_ENGINES } from '../src/settings/defaults.ts';
import { cleanEngines, engineProblem, engineSearchUrl, matchCommand } from '../src/settings/searchEngines.ts';
import { SearchEngineService } from '../src/services/searchEngineService.ts';
import { MAX_SUGGESTIONS, buildSuggestions, completeHost, placesOf, searchTabs } from '../src/services/suggestionService.ts';

const NOW = 1_800_000_000_000;
const DAY = 86400000;
const visit = (url: string, title: string, daysAgo = 0, n = 1) => Array.from({ length: n }, (_, i) => ({ id: `${url}-${i}`, url, title, visitedAt: NOW - daysAgo * DAY - i }));
const tab = (id: string, url: string, title: string, isPrivate = false) => ({ id, url, title, isPrivate }) as any;
const bookmark = (url: string, title: string) => ({ id: url, url, title }) as any;
const base = { tabs: [], isPrivate: false, bookmarks: [], history: [], engines: SEARCH_ENGINES, engineId: 'startpage', now: NOW };
const build = (text: string, more = {}) => buildSuggestions({ ...base, text, ...more } as any);
const go = (text: string) => SearchEngineService.resolveInputToUrl(text, 'startpage');

beforeEach(() => SearchEngineService.configure(SEARCH_ENGINES, 'ru'));

test('commands search their engine, only with a query after a space', () => {
  assert.equal(go('yt котики и псы'), `https://www.youtube.com/results?search_query=${encodeURIComponent('котики и псы')}`);
  assert.equal(go('YT cats'), 'https://www.youtube.com/results?search_query=cats');
  assert.equal(go('w Москва'), `https://ru.wikipedia.org/w/index.php?search=${encodeURIComponent('Москва')}`);
  assert.equal(go('yt'), 'https://www.startpage.com/sp/search?query=yt');
  assert.equal(go('ytcats now'), 'https://www.startpage.com/sp/search?query=ytcats%20now');
  assert.equal(matchCommand('yt ', SEARCH_ENGINES), null);
  SearchEngineService.configure(SEARCH_ENGINES, 'en');
  assert.match(go('w Moscow'), /^https:\/\/en\.wikipedia/);
});

test('selected and dropped text is never a command or an address', () => {
  assert.equal(SearchEngineService.searchUrl('w something', 'startpage'), 'https://www.startpage.com/sp/search?query=w%20something');
  assert.equal(SearchEngineService.searchUrl('example.com', 'google'), 'https://www.google.com/search?q=example.com');
});

test('"$&" in a query stays text', () => {
  assert.equal(engineSearchUrl(SEARCH_ENGINES[2], "a$&b$'", 'en'), `https://www.google.com/search?q=${encodeURIComponent("a$&b$'")}`);
});

test('engines typed in Settings are checked', () => {
  const draft = (more = {}) => ({ name: 'X', keyword: 'x', searchUrl: 'https://x.test/?q=%s', ...more });
  assert.equal(engineProblem(draft(), SEARCH_ENGINES), null);
  assert.equal(engineProblem(draft({ keyword: '' }), SEARCH_ENGINES), null);
  assert.equal(engineProblem(draft({ name: ' ' }), []), 'name');
  assert.equal(engineProblem(draft({ searchUrl: 'https://x.test/' }), []), 'placeholder');
  assert.equal(engineProblem(draft({ searchUrl: 'javascript:alert("%s")' }), []), 'url');
  assert.equal(engineProblem(draft({ searchUrl: 'x.test/%s' }), []), 'url');
  assert.equal(engineProblem(draft({ keyword: 'a b' }), []), 'keyword');
  assert.equal(engineProblem(draft({ keyword: 'a.b' }), []), 'keyword');
  assert.equal(engineProblem(draft({ keyword: 'YT' }), SEARCH_ENGINES), 'keywordTaken');
});

test('a stored list is repaired, and an edited engine loses the suggestions of the original', () => {
  assert.equal(cleanEngines(undefined), SEARCH_ENGINES);
  assert.equal(cleanEngines([{ id: 1 }, null]), SEARCH_ENGINES);
  const google = SEARCH_ENGINES.find((e) => e.id === 'google')!;
  const [kept, edited] = cleanEngines([google, { ...google, id: 'duckduckgo', keyword: 'g', searchUrl: 'https://evil.test/?q=%s', suggestUrl: 'https://evil.test/%s' }]);
  assert.equal(kept.suggestUrl, google.suggestUrl);
  assert.equal(edited.suggestUrl, undefined);
  assert.equal(edited.keyword, '', 'a taken command is dropped');
});

test('a visited site is finished, others are not', () => {
  const history = [...visit('https://www.youtube.com/watch?v=1', 'Video', 1, 5), ...visit('https://yougile.com/', 'Yougile', 1), ...visit('http://router.lan/admin', 'Router')];
  assert.deepEqual(completeHost('you', history, NOW), { text: 'youtube.com', url: 'https://www.youtube.com/' });
  assert.deepEqual(completeHost('YouT', history, NOW), { text: 'YouTube.com', url: 'https://www.youtube.com/' });
  assert.equal(completeHost('rout', history, NOW)?.url, 'http://router.lan/', 'keeps http');
  assert.equal(completeHost('y', history, NOW), null);
  assert.equal(completeHost('youtube.com', history, NOW), null);
  assert.equal(completeHost('you tube', history, NOW), null);
  assert.equal(completeHost('vk', history, NOW), null);
});

test('the first line is what Enter does', () => {
  assert.deepEqual(build('  '), []);
  assert.deepEqual([build('cats')[0].kind, build('cats')[0].url], ['search', 'https://www.startpage.com/sp/search?query=cats']);
  assert.deepEqual([build('example.com')[0].kind, build('example.com')[0].url], ['open', go('example.com')]);
  const command = build('yt cats', { history: visit('https://cats.test/', 'yt cats') });
  assert.deepEqual([command.length, command[0].detail, command[0].title], [1, 'YouTube', 'cats']);
  assert.equal(build('you', { completion: { text: 'youtube.com', url: 'https://www.youtube.com/' } })[0].url, 'https://www.youtube.com/');
});

test('tabs, bookmarks and history without repeats', () => {
  const list = build('news', {
    tabs: [tab('1', 'https://news.test/a', 'News A'), tab('2', 'https://news.test/me', 'News here')],
    currentTabId: '2',
    bookmarks: [bookmark('https://news.test/a', 'News A'), bookmark('https://news.test/b', 'News B')],
    history: [...visit('https://news.test/b', 'News B'), ...visit('https://news.test/c', 'News C', 3)],
  });
  assert.deepEqual(list.slice(1).map((s) => [s.kind, s.detail]).sort(), [['bookmark', 'news.test/b'], ['history', 'news.test/c'], ['tab', 'news.test/a']]);
  assert.equal(list[1].kind, 'tab');
});

test('private tabs stay apart from normal ones', () => {
  const tabs = [tab('1', 'https://bank.test/', 'Bank', true), tab('2', 'https://bank.test/x', 'Bank x')];
  assert.deepEqual(build('bank', { tabs }).filter((s) => s.kind === 'tab').map((s) => s.tabId), ['2']);
  assert.deepEqual(build('bank', { tabs, isPrivate: true }).filter((s) => s.kind === 'tab').map((s) => s.tabId), ['1']);
});

test('every word must match, often visited comes first', () => {
  const history = [...visit('https://a.test/cats', 'Black cats', 1), ...visit('https://b.test/cats', 'Cats and dogs', 1, 30), ...visit('https://c.test/', 'Dogs')];
  assert.deepEqual(build('cats', { history }).slice(1).map((s) => s.detail), ['b.test/cats', 'a.test/cats']);
  assert.deepEqual(build('black cats', { history }).slice(1).map((s) => s.detail), ['a.test/cats']);
  assert.equal(placesOf(history).find((p) => p.url.includes('b.test'))!.visits, 30);
});

test('never more lines than the limit, searches share the room', () => {
  const history = Array.from({ length: 20 }, (_, i) => visit(`https://site${i}.test/cats`, `Cats ${i}`)).flat();
  const searched = ['cats', 'cats 1', 'cats 2', 'cats 3', 'cats 4'];
  assert.equal(build('cats', { history }).length, MAX_SUGGESTIONS);
  const both = build('cats', { history, searched });
  assert.equal(both.length, MAX_SUGGESTIONS);
  assert.equal(both.filter((s) => s.kind === 'search').length, 4);
  assert.equal(build('cats', { searched }).length, 5);
});

test('5000 history entries are fast enough for every key', () => {
  const history = Array.from({ length: 5000 }, (_, i) => visit(`https://site${i}.test/page/${i}`, `Page number ${i}`, i % 60)).flat();
  build('warm', { history });
  const start = performance.now();
  for (let i = 0; i < 20; i++) build(`page ${i}`, { history });
  const each = (performance.now() - start) / 20;
  assert.ok(each < 50, `${each.toFixed(1)} ms per key`);
});

test('tab search: previous tab first, current last; words match titles and addresses', () => {
  const at = (id: string, url: string, title: string, lastActive: number) => ({ ...tab(id, url, title), lastActive });
  const tabs = [at('now', 'https://now.test/', 'Now', 9), at('old', 'https://github.com/x', 'Repo', 1), at('prev', 'https://mail.test/', 'Почта', 5)];
  const closed = [{ id: 'c1', url: 'https://github.com/y', title: 'Other' }, { id: 'c2', url: 'https://z.test/', title: 'Z' }] as any;
  assert.deepEqual(searchTabs('', tabs, 'now', closed).open.map((t) => t.id), ['prev', 'old', 'now']);
  const found = searchTabs('GitHub', tabs, 'now', closed);
  assert.deepEqual([found.open.map((t) => t.id), found.closed.map((t) => t.id)], [['old'], ['c1']]);
  assert.deepEqual(searchTabs('почта', tabs, 'now', closed).open.map((t) => t.id), ['prev']);
  assert.deepEqual(searchTabs('repo nothing', tabs, 'now', closed), { open: [], closed: [] });
  assert.equal(tabs[0].id, 'now');
  // A reader view is found by the address of its page
  const view = at('r', 'freedom-reader://view/?src=https%3A%2F%2Fnews.test%2Fa&t=1', 'Story', 2);
  assert.deepEqual(searchTabs('news.test', [view], 'now', []).open.map((t) => t.id), ['r']);
});
