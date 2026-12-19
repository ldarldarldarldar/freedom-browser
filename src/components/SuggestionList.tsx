import React, { useState } from 'react';
import { Globe, History, Search, Star } from 'lucide-react';
import type { OmniboxList } from '../hooks/useOmnibox';
import type { Suggestion } from '../services/suggestionService';
import { useTranslation } from '../i18n';

const Icon: React.FC<{ item: Suggestion }> = ({ item }) => {
  const [failed, setFailed] = useState(false);
  const className = 'w-3.5 h-3.5 shrink-0 text-[var(--fb-text-3)]';
  if (item.kind === 'search') return <Search className={className} />;
  if (item.favicon && !failed) return <img src={item.favicon} alt="" className="w-3.5 h-3.5 shrink-0 rounded-sm object-contain" onError={() => setFailed(true)} />;
  if (item.kind === 'history') return <History className={className} />;
  if (item.kind === 'bookmark') return <Star className={className} />;
  return <Globe className={className} />;
};

/** Suggestions under (or above) an address field, drawn as its continuation. The parent is position: relative.
 *  wide: wider than the field (toolbar docked to a side), so the list needs its own edge there. */
export const SuggestionList: React.FC<{ list: OmniboxList; up?: boolean; className?: string; wide?: boolean }> = ({ list, up = false, wide = false, className = 'left-0 right-0' }) => {
  const { t } = useTranslation();
  const label = (item: Suggestion) =>
    item.kind === 'tab' ? t('suggest.tab') : item.kind === 'bookmark' ? t('suggest.bookmark') : item.kind === 'open' ? t('suggest.open') : '';
  return (
    <ul
      id={list.id}
      role="listbox"
      aria-label={t('suggest.label')}
      data-omnibox-list
      // Keeps the focus, and with it the list, while a line is clicked
      onMouseDown={(e) => e.preventDefault()}
      className={`absolute ${className} ${
        up ? 'bottom-full -mb-px rounded-t-[var(--fb-radius-md)]' : 'top-full -mt-px rounded-b-[var(--fb-radius-md)]'
      } z-50 py-1 overflow-hidden border border-emerald-500/50 ${wide ? '' : up ? 'border-b-0' : 'border-t-0'} bg-[var(--fb-surface)] shadow-[var(--fb-shadow-pop)] text-left`}
    >
      {list.suggestions.map((item, index) => (
        <li
          key={item.key}
          id={`${list.id}-${index}`}
          role="option"
          aria-selected={index === list.selected}
          data-kind={item.kind}
          onClick={() => list.onRun(item)}
          className={`flex items-center gap-2.5 h-8 px-3 text-xs cursor-pointer ${
            index === list.selected ? 'bg-[var(--fb-surface-hover)] text-[var(--fb-text)]' : 'text-[var(--fb-text)] hover:bg-[var(--fb-surface-hover)]'
          }`}
        >
          <Icon item={item} />
          <span className="truncate min-w-0 shrink">{item.title}</span>
          {item.detail && (
            <span className="truncate min-w-[25%] flex-1 text-[var(--fb-text-2)]">
              {item.kind === 'search' ? t('suggest.searchIn', { engine: item.detail }) : item.detail}
            </span>
          )}
          {label(item) && <span className="ml-auto shrink-0 text-[11px] text-[var(--fb-text-2)]">{label(item)}</span>}
        </li>
      ))}
    </ul>
  );
};
