// What the address bar offers while typing: open tabs, bookmarks, history, search commands and, when turned on,
// suggestions of the search engine. Pure functions: `npm run test:omnibox` covers them.
import type { Bookmark, BrowserTab, ClosedTabEntry, HistoryItem } from '../browser/types';
import type { SearchEngine } from '../settings/types';
import { matchCommand } from '../settings/searchEngines';
import { SearchEngineService } from './searchEngineService';

export const MAX_SUGGESTIONS = 8;

export interface Suggestion {
  kind: 'open' | 'search' | 'tab' | 'bookmark' | 'history';
  key: string;
  title: string;
  /** Second, grey part of the line: the address, or the engine for a search */
  detail: string;
  url: string;
  tabId?: string;
  favicon?: string;
}

interface Place {
  url: string;
  title: string;
  favicon?: string;
  visits: number;
  lastVisit: number;
}

/** Address as people type it: no scheme, no www., no trailing slash */
export const bareUrl = (url: string) => url.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '');
const isWeb = (url: string) => /^https?:\/\//i.test(url);
const hostOf = (url: string) => bareUrl(url).split(/[/?#]/)[0].toLowerCase();

let cache: { history: HistoryItem[]; places: Place[] } | null = null;
/** History has an entry per visit: one place per address, with the number of visits */
export function placesOf(history: HistoryItem[]): Place[] {
  if (cache?.history === history) return cache.places;
  const byUrl = new Map<string, Place>();
  for (const item of history) {
    if (item.url.startsWith('freedom://')) continue;
    const key = bareUrl(item.url);
    const visits = Math.max(1, item.visitCount || 1);
    const known = byUrl.get(key);
    if (!known) {
      byUrl.set(key, { url: item.url, title: item.title, favicon: item.favicon, visits, lastVisit: item.visitedAt });
      continue;
    }
    known.visits += visits;
    if (item.visitedAt > known.lastVisit) Object.assign(known, { url: item.url, title: item.title, lastVisit: item.visitedAt });
    known.favicon ||= item.favicon;
  }
  cache = { history, places: [...byUrl.values()] };
  return cache.places;
}

/** Often and recently visited first: the weight of a visit halves about every two weeks */
const frecency = (place: Place, now: number) => Math.log2(1 + place.visits) * 10 * 0.5 ** (Math.max(0, now - place.lastVisit) / (14 * 86400000));

/** How well the words match, or 0. Every word must be in the title or the address. */
function matchScore(words: string[], title: string, url: string): number {
  const name = title.toLowerCase();
  const address = bareUrl(url).toLowerCase();
  let score = 0;
  for (const word of words) {
    if (address.startsWith(word)) score += 40;
    else if (name.startsWith(word)) score += 30;
    else if (` ${name}`.includes(` ${word}`) || /[./_-]/.test(address[address.indexOf(word) - 1] ?? '')) score += 20;
    else if (name.includes(word) || address.includes(word)) score += 8;
    else return 0;
  }
  return score;
}

/**
 * The site to finish typing: "you" → "youtube.com". Only sites already visited, and only their host.
 * The visited address keeps its scheme, so an http-only site opens as it did before.
 */
export function completeHost(typed: string, history: HistoryItem[], now = Date.now()): { text: string; url: string } | null {
  const start = typed.toLowerCase();
  if (start.length < 2 || !/^[\p{L}\p{N}.-]+$/u.test(start)) return null;
  const hosts = new Map<string, { score: number; url: string; lastVisit: number }>();
  for (const place of placesOf(history)) {
    if (!isWeb(place.url)) continue;
    const host = hostOf(place.url);
    if (host === start || !host.startsWith(start)) continue;
    const known = hosts.get(host) || { score: 0, url: '', lastVisit: -1 };
    known.score += frecency(place, now);
    if (place.lastVisit > known.lastVisit) {
      known.lastVisit = place.lastVisit;
      known.url = `${new URL(place.url).origin}/`;
    }
    hosts.set(host, known);
  }
  const best = [...hosts].sort((a, b) => b[1].score - a[1].score || a[0].length - b[0].length)[0];
  // What was typed stays as typed: only the rest is added
  return best ? { text: typed + best[0].slice(typed.length), url: best[1].url } : null;
}

export interface SuggestionInput {
  text: string;
  /** Result of completeHost when the bar shows it: the first line then opens that site */
  completion?: { text: string; url: string } | null;
  tabs: BrowserTab[];
  currentTabId?: string;
  isPrivate: boolean;
  bookmarks: Bookmark[];
  history: HistoryItem[];
  engines: SearchEngine[];
  engineId: string;
  /** Answer of the search engine for this text */
  searched?: string[];
  now?: number;
}

/** The first line is what Enter does with the typed text; the rest are the best matches */
export function buildSuggestions(input: SuggestionInput): Suggestion[] {
  const text = input.text.trim();
  if (!text) return [];
  const now = input.now ?? Date.now();
  const command = matchCommand(text, input.engines);
  const engine = command?.engine ?? SearchEngineService.getEngine(input.engineId);
  const target = input.completion?.url ?? SearchEngineService.resolveInputToUrl(text, input.engineId);
  const isSearch = !input.completion && (Boolean(command) || target === SearchEngineService.searchUrl(text, input.engineId));
  const first: Suggestion = isSearch
    ? { kind: 'search', key: 'first', title: command?.query ?? text, detail: engine.name, url: target }
    : { kind: 'open', key: 'first', title: input.completion?.text ?? text, detail: '', url: target };

  const searches: Suggestion[] = (input.searched || [])
    .filter((s) => s.toLowerCase() !== first.title.toLowerCase())
    .map((s) => ({ kind: 'search', key: `search:${s}`, title: s, detail: engine.name, url: SearchEngineService.searchUrl(s, engine.id) }));
  // "yt cats" is a search and nothing else
  if (command) return [first, ...searches].slice(0, MAX_SUGGESTIONS);

  const words = bareUrl(text.toLowerCase()).split(/\s+/).filter(Boolean);
  if (!words.length) return [first];
  const found: Array<Suggestion & { score: number }> = [];
  const taken = new Set<string>([bareUrl(target)]);
  const visits = new Map(placesOf(input.history).map((place) => [bareUrl(place.url), place]));

  // Private tabs are never offered in a normal tab, and the other way round
  for (const tab of input.tabs) {
    if (tab.id === input.currentTabId || Boolean(tab.isPrivate) !== input.isPrivate || tab.url.startsWith('freedom://')) continue;
    const score = matchScore(words, tab.title, tab.url);
    if (score) found.push({ kind: 'tab', key: `tab:${tab.id}`, title: tab.title, detail: bareUrl(tab.url), url: tab.url, tabId: tab.id, favicon: tab.favicon, score: score + 35 });
  }
  const add = (kind: 'bookmark' | 'history', url: string, title: string, favicon: string | undefined, bonus: number) => {
    const bare = bareUrl(url);
    if (taken.has(bare)) return;
    const score = matchScore(words, title, url);
    if (!score) return;
    taken.add(bare);
    const place = visits.get(bare);
    found.push({ kind, key: `${kind}:${url}`, title: title || bare, detail: bare, url, favicon: favicon || place?.favicon, score: score + bonus + (place ? frecency(place, now) : 0) });
  };
  for (const tab of found) taken.add(bareUrl(tab.url));
  for (const bookmark of input.bookmarks) add('bookmark', bookmark.url, bookmark.title, bookmark.favicon, 15);
  for (const place of visits.values()) add('history', place.url, place.title, place.favicon, 0);
  found.sort((a, b) => b.score - a.score);

  // Searches get up to three lines, places the rest; either fills what the other leaves
  const room = MAX_SUGGESTIONS - 1;
  const places = found.slice(0, Math.max(room - 3, room - searches.length)).map(({ score: _score, ...suggestion }) => suggestion);
  return [first, ...places, ...searches.slice(0, room - places.length)];
}

const CLOSED_WITHOUT_QUERY = 8;

/**
 * Tab search (Ctrl+Shift+A): open tabs, then recently closed ones. Without a query the tab used before this one
 * comes first, so the shortcut and Enter switch between two tabs; the current tab is last.
 */
export function searchTabs(query: string, tabs: BrowserTab[], activeTabId: string, closed: ClosedTabEntry[]): { open: BrowserTab[]; closed: ClosedTabEntry[] } {
  const words = query.toLowerCase().split(/\s+/).map(bareUrl).filter(Boolean);
  const byUse = [...tabs].sort((a, b) => Number(a.id === activeTabId) - Number(b.id === activeTabId) || (b.lastActive || 0) - (a.lastActive || 0));
  if (!words.length) return { open: byUse, closed: closed.slice(0, CLOSED_WITHOUT_QUERY) };
  const match = <T extends { title: string; url: string }>(list: T[]) =>
    list
      .map((item) => ({ item, score: matchScore(words, item.title || '', SearchEngineService.addressOf(item.url)) }))
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
      .map(({ item }) => item);
  return { open: match(byUse), closed: match(closed) };
}
