// Search engines and their short commands ("yt cats"). Pure functions: `npm run test:omnibox` covers them.
import type { SearchEngine } from './types';
import { SEARCH_ENGINES } from './defaults';

const MAX_ENGINES = 100;

export function engineSearchUrl(engine: SearchEngine, query: string, language: string): string {
  // Replacer functions: "$&" in a query is text, not a pattern
  return engine.searchUrl.replace(/%l/g, () => (language === 'ru' ? 'ru' : 'en')).replace(/%s/g, () => encodeURIComponent(query.trim()));
}

/** "yt cats" → YouTube and "cats". A command alone, without a query, is an ordinary input. */
export function matchCommand(input: string, engines: SearchEngine[]): { engine: SearchEngine; query: string } | null {
  const match = input.trim().match(/^(\S+)\s+(\S[\s\S]*)$/);
  if (!match) return null;
  const word = match[1].toLowerCase();
  const engine = engines.find((e) => e.keyword && e.keyword.toLowerCase() === word);
  return engine ? { engine, query: match[2] } : null;
}

export type EngineProblem = 'name' | 'url' | 'placeholder' | 'keyword' | 'keywordTaken';

/** What is wrong with an engine typed in Settings, or null */
export function engineProblem(draft: Pick<SearchEngine, 'name' | 'searchUrl' | 'keyword'>, others: SearchEngine[]): EngineProblem | null {
  if (!draft.name.trim()) return 'name';
  if (!draft.searchUrl.includes('%s')) return 'placeholder';
  try {
    const url = new URL(draft.searchUrl.trim().replace(/%[sl]/g, 'x'));
    if (!/^https?:$/.test(url.protocol) || !url.hostname) return 'url';
  } catch {
    return 'url';
  }
  const keyword = draft.keyword.trim().toLowerCase();
  // With a dot, slash or colon it would look like an address
  if (keyword && !/^[^\s./\\:%]{1,20}$/.test(keyword)) return 'keyword';
  if (keyword && others.some((e) => e.keyword.toLowerCase() === keyword)) return 'keywordTaken';
  return null;
}

/** The stored list, re-checked: broken entries are dropped, and a list without any engine becomes the default one */
export function cleanEngines(stored: unknown): SearchEngine[] {
  if (!Array.isArray(stored)) return SEARCH_ENGINES;
  const result: SearchEngine[] = [];
  for (const raw of stored.slice(0, MAX_ENGINES)) {
    if (!raw || typeof raw.id !== 'string' || typeof raw.name !== 'string' || typeof raw.searchUrl !== 'string') continue;
    if (result.some((e) => e.id === raw.id)) continue;
    const builtIn = SEARCH_ENGINES.find((e) => e.id === raw.id);
    const engine: SearchEngine = { id: raw.id, name: raw.name, searchUrl: raw.searchUrl, keyword: typeof raw.keyword === 'string' ? raw.keyword : '' };
    // Suggestions belong to the built-in address: an edited engine must not send the text elsewhere
    if (builtIn?.suggestUrl && builtIn.searchUrl === raw.searchUrl) engine.suggestUrl = builtIn.suggestUrl;
    const problem = engineProblem(engine, result);
    if (problem === 'keyword' || problem === 'keywordTaken') engine.keyword = '';
    else if (problem) continue;
    result.push(engine);
  }
  return result.length ? result : SEARCH_ENGINES;
}
