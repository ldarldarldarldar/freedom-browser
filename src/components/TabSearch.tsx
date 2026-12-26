import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Globe, RotateCcw, Search, VenetianMask, X } from 'lucide-react';
import { BrowserTab, ClosedTabEntry } from '../browser/types';
import { SearchEngineService } from '../services/searchEngineService';
import { searchTabs } from '../services/suggestionService';
import { FreedomMark } from './FreedomLogo';
import { useTranslation } from '../i18n';

interface TabSearchProps {
  tabs: BrowserTab[];
  activeTabId: string;
  closedTabs: ClosedTabEntry[];
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onReopen: (closedId: string) => void;
  onClose: () => void;
}

const SiteIcon: React.FC<{ src?: string; internal?: boolean }> = ({ src, internal }) => {
  const [failed, setFailed] = useState(false);
  if (internal) return <FreedomMark size={14} className="shrink-0 text-[var(--fb-text-2)]" />;
  if (!src || failed) return <Globe className="w-3.5 h-3.5 shrink-0 text-[var(--fb-text-3)]" />;
  return <img src={src} alt="" className="w-3.5 h-3.5 shrink-0 rounded-sm" onError={() => setFailed(true)} />;
};

/** Ctrl+Shift+A: jump to an open tab or bring back a closed one */
export const TabSearch: React.FC<TabSearchProps> = ({ tabs, activeTabId, closedTabs, onSelectTab, onCloseTab, onReopen, onClose }) => {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => inputRef.current?.focus(), []);

  const found = useMemo(() => searchTabs(query, tabs, activeTabId, closedTabs), [query, tabs, activeTabId, closedTabs]);
  const rows = [...found.open.map((tab) => ({ tab, closed: null })), ...found.closed.map((closed) => ({ tab: null, closed }))];
  const current = Math.min(selected, rows.length - 1);
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [current, query]);

  const choose = (index: number) => {
    const row = rows[index];
    if (!row) return;
    onClose();
    if (row.tab) onSelectTab(row.tab.id);
    else onReopen(row.closed.id);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (step && rows.length) {
      e.preventDefault();
      setSelected((current + step + rows.length) % rows.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(current);
    }
  };

  const heading = (text: string) => <div className="px-3 pt-2.5 pb-1 text-[11px] text-[var(--fb-text-3)]">{text}</div>;
  const line = (index: number, key: string, icon: React.ReactNode, title: string, address: string, extra: React.ReactNode) => (
    <div
      key={key}
      id={`tab-search-row-${index}`}
      role="option"
      aria-selected={index === current}
      onMouseMove={() => index !== current && setSelected(index)}
      onClick={() => choose(index)}
      className={`group flex items-center gap-2.5 h-9 px-3 rounded-[var(--fb-radius-md)] cursor-pointer ${index === current ? 'bg-[var(--fb-surface-hover)]' : ''}`}
    >
      {icon}
      <span className="min-w-0 truncate text-xs text-[var(--fb-text)]">{title}</span>
      <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--fb-text-3)]">{address}</span>
      {extra}
    </div>
  );

  return (
    <div
      id="tab-search"
      data-panel="tabSearch"
      role="dialog"
      aria-label={t('tabSearch.title')}
      className="fixed left-1/2 -translate-x-1/2 top-[calc(var(--fb-top-chrome)+12px)] z-[60] w-[min(560px,calc(100vw-24px))] rounded-[var(--fb-radius-lg)] border border-[var(--fb-border-strong)] bg-[var(--fb-surface)] shadow-[var(--fb-shadow-pop)] animate-fade-in app-no-drag overflow-hidden"
    >
      <div className="flex items-center gap-2.5 h-11 px-3.5 border-b border-[var(--fb-border)]">
        <Search className="w-4 h-4 shrink-0 text-[var(--fb-text-3)]" />
        <input
          ref={inputRef}
          id="tab-search-input"
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls="tab-search-list"
          aria-activedescendant={rows.length ? `tab-search-row-${current}` : undefined}
          value={query}
          spellCheck={false}
          placeholder={t('tabSearch.placeholder')}
          onChange={(e) => { setQuery(e.target.value); setSelected(0); }}
          onKeyDown={onKeyDown}
          className="flex-1 min-w-0 bg-transparent text-[13px] text-[var(--fb-text)] placeholder-[var(--fb-text-3)] focus:outline-none"
        />
      </div>
      <div ref={listRef} id="tab-search-list" role="listbox" aria-label={t('tabSearch.title')} className="max-h-[min(420px,60vh)] overflow-y-auto p-1.5">
        {rows.length === 0 && <div className="px-3 py-6 text-center text-xs text-[var(--fb-text-3)]">{t('tabSearch.nothing')}</div>}
        {found.open.length > 0 && heading(t('tabSearch.open'))}
        {found.open.map((tab, index) => {
          const internal = tab.url.startsWith('freedom://');
          return line(
            index,
            tab.id,
            tab.isPrivate ? <VenetianMask className="w-3.5 h-3.5 shrink-0 text-[var(--fb-text-2)]" /> : <SiteIcon src={tab.favicon} internal={internal} />,
            tab.url === 'freedom://newtab' ? t('tab.newTab') : tab.title || tab.url,
            internal ? '' : SearchEngineService.formatDisplayUrl(tab.url),
            <>
              {tab.id === activeTabId && <span className="shrink-0 text-[11px] text-[var(--fb-text-3)]">{t('tabSearch.current')}</span>}
              <button
                type="button"
                tabIndex={-1}
                title={t('tab.close')}
                aria-label={t('tab.close')}
                onClick={(e) => { e.stopPropagation(); onCloseTab(tab.id); inputRef.current?.focus(); }}
                className={`w-6 h-6 shrink-0 flex items-center justify-center rounded text-[var(--fb-text-3)] hover:text-[var(--fb-text)] hover:bg-[var(--fb-surface-3)] ${index === current ? '' : 'opacity-0'}`}
              >
                <X className="w-3 h-3" />
              </button>
            </>,
          );
        })}
        {found.closed.length > 0 && heading(t('tabSearch.closed'))}
        {found.closed.map((closed, i) => line(
          found.open.length + i, closed.id, <SiteIcon src={closed.favicon} />, closed.title || closed.url, SearchEngineService.formatDisplayUrl(closed.url),
          <RotateCcw className={`w-3 h-3 mr-1.5 shrink-0 text-[var(--fb-text-3)] ${found.open.length + i === current ? '' : 'opacity-0'}`} />,
        ))}
      </div>
    </div>
  );
};
