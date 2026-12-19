import React, { useState } from 'react';
import { Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { SearchEngine, SearchEngineId } from '../settings/types';
import { SEARCH_ENGINES } from '../settings/defaults';
import { EngineProblem, cleanEngines, engineProblem } from '../settings/searchEngines';
import { TranslationKey, useTranslation } from '../i18n';

interface SearchSettingsProps {
  engines: SearchEngine[];
  defaultId: SearchEngineId;
  suggestions: boolean;
  onChangeEngines: (engines: SearchEngine[], defaultId: SearchEngineId) => void;
  onChangeSuggestions: (enabled: boolean) => void;
}

const PROBLEMS: Record<EngineProblem, TranslationKey> = {
  name: 'searchSettings.errorName',
  url: 'searchSettings.errorUrl',
  placeholder: 'searchSettings.errorPlaceholder',
  keyword: 'searchSettings.errorKeyword',
  keywordTaken: 'searchSettings.errorKeywordTaken',
};
const field = 'w-full h-8 bg-black/40 border border-white/10 rounded-lg px-2.5 text-xs text-white focus:outline-none focus:border-emerald-500/50';

/** Settings → Search: the engines, their commands for the address bar, and the engine's suggestions */
export const SearchSettings: React.FC<SearchSettingsProps> = ({ engines, defaultId, suggestions, onChangeEngines, onChangeSuggestions }) => {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<SearchEngine | null>(null);
  const [problem, setProblem] = useState<EngineProblem | null>(null);
  const current = engines.find((e) => e.id === defaultId) || engines[0];

  const edit = (engine: SearchEngine) => {
    setDraft(engine);
    setProblem(null);
  };
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    const engine = { ...draft, name: draft.name.trim(), searchUrl: draft.searchUrl.trim(), keyword: draft.keyword.trim().toLowerCase() };
    const found = engineProblem(engine, engines.filter((other) => other.id !== engine.id));
    setProblem(found);
    if (found) return;
    const exists = engines.some((other) => other.id === engine.id);
    // cleanEngines also decides whether the engine may keep its suggestions
    onChangeEngines(cleanEngines(exists ? engines.map((other) => (other.id === engine.id ? engine : other)) : [...engines, engine]), current.id);
    setDraft(null);
  };

  // A plain function, not a component: a component defined here would lose the focus on every key
  const renderForm = () =>
    draft && (
      <form id="search-engine-form" onSubmit={save} className="p-3 space-y-2.5 bg-white/[0.03]">
        <div className="flex gap-2.5">
          <label className="flex-1 min-w-0">
            <span className="block mb-1 text-[11px] text-neutral-400">{t('searchSettings.name')}</span>
            <input id="search-engine-name" autoFocus value={draft.name} maxLength={60} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={field} />
          </label>
          <label className="w-28 shrink-0">
            <span className="block mb-1 text-[11px] text-neutral-400">{t('searchSettings.keyword')}</span>
            <input id="search-engine-keyword" value={draft.keyword} maxLength={20} spellCheck={false} onChange={(e) => setDraft({ ...draft, keyword: e.target.value })} className={`${field} font-mono`} />
          </label>
        </div>
        <label className="block">
          <span className="block mb-1 text-[11px] text-neutral-400">{t('searchSettings.url')}</span>
          <input id="search-engine-url" value={draft.searchUrl} maxLength={1000} spellCheck={false} placeholder="https://example.com/search?q=%s" onChange={(e) => setDraft({ ...draft, searchUrl: e.target.value })} className={`${field} font-mono`} />
        </label>
        {problem && <p id="search-engine-problem" role="alert" className="text-[11px] text-amber-400">{t(PROBLEMS[problem])}</p>}
        <div className="flex gap-2">
          <button type="submit" id="search-engine-save" className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--fb-accent)] text-[var(--fb-on-accent)] hover:opacity-90">{t('searchSettings.save')}</button>
          <button type="button" onClick={() => setDraft(null)} className="px-3 py-1.5 rounded-lg text-xs text-neutral-300 hover:bg-white/[0.08]">{t('closeConfirm.cancel')}</button>
        </div>
      </form>
    );

  const changed = JSON.stringify(engines) !== JSON.stringify(SEARCH_ENGINES);
  return (
    <div className="space-y-5">
      <div>
        <label htmlFor="settings-search-engine" className="text-xs font-medium text-neutral-300 block mb-1.5">{t('settings.defaultSearchEngine')}</label>
        <select
          id="settings-search-engine"
          value={current.id}
          onChange={(e) => onChangeEngines(engines, e.target.value)}
          className="w-full max-w-xs bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500/50 cursor-pointer"
        >
          {engines.map((engine) => <option key={engine.id} value={engine.id}>{engine.name}</option>)}
        </select>
      </div>

      <label className="flex items-center justify-between gap-3 cursor-pointer">
        <span>
          <span className="text-xs text-neutral-200 font-medium block">{t('searchSettings.suggestions')}</span>
          <span className={`text-[11px] block ${suggestions && !current.suggestUrl ? 'text-amber-400' : 'text-neutral-400'}`}>
            {t(current.suggestUrl ? 'searchSettings.suggestionsDesc' : 'searchSettings.suggestionsNone', { engine: current.name })}
          </span>
        </span>
        <input type="checkbox" id="settings-search-suggestions" checked={suggestions} onChange={(e) => onChangeSuggestions(e.target.checked)} className="accent-emerald-500 w-4 h-4 rounded cursor-pointer shrink-0" />
      </label>

      <div>
        <h4 className="text-xs font-medium text-neutral-200">{t('searchSettings.engines')}</h4>
        <p className="text-[11px] text-neutral-400 mt-0.5 mb-2.5">{t('searchSettings.enginesDesc')}</p>
        <ul id="search-engine-list" className="rounded-xl border border-white/[0.08] divide-y divide-white/[0.06] overflow-hidden">
          {engines.map((engine) =>
            draft?.id === engine.id ? (
              <li key={engine.id}>{renderForm()}</li>
            ) : (
              <li key={engine.id} data-engine={engine.id} className="flex items-center gap-3 px-3 py-2">
                <span className="w-12 shrink-0 font-mono text-xs text-emerald-400 truncate">{engine.keyword || '–'}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-xs text-white truncate">{engine.name}</span>
                  <span className="block text-[11px] text-neutral-500 truncate">{engine.searchUrl}</span>
                </span>
                {engine.id === current.id && <span className="text-[11px] text-neutral-400 shrink-0">{t('searchSettings.isDefault')}</span>}
                <button type="button" title={t('searchSettings.edit')} aria-label={`${t('searchSettings.edit')}: ${engine.name}`} onClick={() => edit(engine)} className="p-1.5 rounded-md text-neutral-400 hover:text-white hover:bg-white/[0.08]">
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                {engine.id !== current.id && (
                  <button type="button" data-remove title={t('searchSettings.remove')} aria-label={`${t('searchSettings.remove')}: ${engine.name}`} onClick={() => onChangeEngines(engines.filter((other) => other.id !== engine.id), current.id)} className="p-1.5 rounded-md text-neutral-400 hover:text-rose-300 hover:bg-white/[0.08]">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </li>
            )
          )}
          {draft && !engines.some((engine) => engine.id === draft.id) && <li>{renderForm()}</li>}
        </ul>
        <div className="flex gap-2 mt-2.5">
          <button type="button" id="search-engine-add" onClick={() => edit({ id: `engine-${Date.now().toString(36)}`, name: '', keyword: '', searchUrl: '' })} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-neutral-200 border border-white/10 hover:bg-white/[0.08]">
            <Plus className="w-3.5 h-3.5" />
            {t('searchSettings.add')}
          </button>
          {changed && (
            <button type="button" id="search-engine-reset" onClick={() => { setDraft(null); onChangeEngines(SEARCH_ENGINES, SEARCH_ENGINES.some((e) => e.id === current.id) ? current.id : SEARCH_ENGINES[0].id); }} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-neutral-400 hover:text-white hover:bg-white/[0.08]">
              <RotateCcw className="w-3.5 h-3.5" />
              {t('searchSettings.reset')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
