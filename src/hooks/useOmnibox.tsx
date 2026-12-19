import React, { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BrowserTab } from '../browser/types';
import { SearchEngine, SearchEngineId } from '../settings/types';
import { matchCommand } from '../settings/searchEngines';
import { BookmarkService } from '../services/bookmarkService';
import { HistoryService } from '../services/historyService';
import { SearchEngineService } from '../services/searchEngineService';
import { Suggestion, buildSuggestions, completeHost } from '../services/suggestionService';

/** What every address field needs to know about the browser; provided once by App */
export interface OmniboxData {
  tabs: BrowserTab[];
  engines: SearchEngine[];
  engineId: SearchEngineId;
  searchSuggestions: boolean;
  onSwitchTab: (tabId: string) => void;
}
const OmniboxContext = createContext<OmniboxData | null>(null);
export const OmniboxProvider = OmniboxContext.Provider;

const SUGGEST_DELAY_MS = 150;

interface OmniboxOptions {
  value: string;
  setValue: (value: string) => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
  currentTab?: BrowserTab;
  isPrivate?: boolean;
  onNavigate: (url: string) => void;
}

/**
 * Typing in an address field: suggestions, finishing the address of a visited site, arrow keys.
 * Used by the toolbar, the New Tab page and the split view headers.
 */
export function useOmnibox({ value, setValue, inputRef, currentTab, isPrivate = false, onNavigate }: OmniboxOptions) {
  const data = useContext(OmniboxContext);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [completion, setCompletion] = useState<{ text: string; url: string } | null>(null);
  const [selected, setSelected] = useState(0);
  const [searched, setSearched] = useState<{ text: string; list: string[] }>({ text: '', list: [] });
  const [historyVersion, setHistoryVersion] = useState(0);

  const engines = data?.engines ?? [];
  const engineId = data?.engineId ?? '';
  const suggestions = useMemo<Suggestion[]>(
    () =>
      open
        ? buildSuggestions({
            text: typed,
            completion,
            tabs: data?.tabs ?? [],
            currentTabId: currentTab?.id,
            isPrivate,
            bookmarks: BookmarkService.getBookmarks(),
            history: HistoryService.getHistory(),
            engines,
            engineId,
            searched: searched.text === typed ? searched.list : [],
          })
        : [],
    [open, typed, completion, data?.tabs, currentTab?.id, isPrivate, engines, engineId, searched, historyVersion]
  );

  // The added part of the address is selected, so the next key replaces it
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (open && completion && selected === 0 && input && document.activeElement === input && input.value === completion.text) {
      input.setSelectionRange(typed.length, completion.text.length);
    }
  }, [completion, typed, open, selected]);

  // Suggestions of the search engine: only when turned on, never in incognito, never for addresses
  const askEngine = Boolean(data?.searchSuggestions) && !isPrivate && open;
  useEffect(() => {
    const text = typed.trim();
    if (!askEngine || !text) return;
    const command = matchCommand(text, engines);
    const engine = command?.engine ?? SearchEngineService.getEngine(engineId);
    if (!engine.suggestUrl || (!command && (SearchEngineService.isLikelyUrl(text) || /^([a-z]:)?[\\/~.]|^[a-z][a-z0-9+.-]*:/i.test(text)))) return;
    let current = true;
    const timer = setTimeout(() => {
      window.electronAPI?.searchSuggest?.(engine.suggestUrl!, command?.query ?? text)
        .then((list) => { if (current) setSearched({ text: typed, list }); })
        .catch(() => {});
    }, SUGGEST_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [askEngine, typed, engines, engineId]);

  const close = () => {
    setOpen(false);
    setCompletion(null);
    setSelected(0);
  };

  const run = (suggestion: Suggestion) => {
    close();
    inputRef.current?.blur();
    if (suggestion.kind === 'tab' && suggestion.tabId && data) {
      setValue(currentTab && !currentTab.url.startsWith('freedom://newtab') ? SearchEngineService.addressOf(currentTab.url) : '');
      data.onSwitchTab(suggestion.tabId);
      return;
    }
    onNavigate(suggestion.url);
  };

  /** Text the field shows while a line is selected */
  const textOf = (index: number) => {
    const item = suggestions[index];
    if (!item || index === 0) return completion?.text ?? typed;
    return item.kind === 'search' ? item.title : SearchEngineService.addressOf(item.url);
  };
  const select = (index: number) => {
    setSelected(index);
    setValue(textOf(index));
  };

  const onChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const text = input.value;
    const native = e.nativeEvent as InputEvent;
    // Only plain typing at the end is finished: not deleting, pasting or an unfinished IME word
    const typing = native.inputType === 'insertText' && !native.isComposing && input.selectionStart === text.length;
    const completed = typing ? completeHost(text, HistoryService.getHistory()) : null;
    setTyped(text);
    setCompletion(completed);
    setSelected(0);
    setOpen(Boolean(text.trim()));
    setValue(completed?.text ?? text);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || !suggestions.length || e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      select((selected + step + suggestions.length) % suggestions.length);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setValue(typed);
      close();
    } else if (e.key === 'Delete' && e.shiftKey && suggestions[selected]?.kind === 'history') {
      e.preventDefault();
      HistoryService.deleteByUrl(suggestions[selected].url);
      setSelected(0);
      setValue(typed);
      setCompletion(null);
      setHistoryVersion((v) => v + 1);
    }
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const chosen = open ? suggestions[selected] ?? suggestions[0] : undefined;
    if (chosen) return run(chosen);
    if (!value.trim()) return;
    inputRef.current?.blur();
    onNavigate(SearchEngineService.resolveInputToUrl(value, engineId));
  };

  const isOpen = open && suggestions.length > 0;
  return {
    isOpen,
    close,
    onSubmit,
    inputProps: {
      onChange,
      onKeyDown,
      onBlur: close,
      role: 'combobox' as const,
      autoComplete: 'off',
      'aria-autocomplete': 'both' as const,
      'aria-expanded': isOpen,
      'aria-controls': isOpen ? listId : undefined,
      'aria-activedescendant': isOpen ? `${listId}-${selected}` : undefined,
    },
    list: { id: listId, suggestions, selected, onRun: run },
  };
}

export type OmniboxList = ReturnType<typeof useOmnibox>['list'];
