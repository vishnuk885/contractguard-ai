import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import {
  getLegalDocumentTypeLabel,
  LEGAL_DOCUMENT_TYPES,
  LegalDocumentCategoryValue,
  LegalDocumentTypeDef,
} from '../../../shared/legalDocumentTypes.ts';

interface DocumentTypeSearchSelectProps {
  value: LegalDocumentCategoryValue;
  onChange: (value: LegalDocumentCategoryValue) => void;
}

const POPULAR_SHORTCUTS: LegalDocumentCategoryValue[] = [
  'Other',
  'MSA',
  'NDA',
  'SaaS_Subscription',
  'DPA',
  'Employment',
  'Commercial_Lease',
];

export function DocumentTypeSearchSelect({ value, onChange }: DocumentTypeSearchSelectProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const selectedDef = useMemo(
    () => LEGAL_DOCUMENT_TYPES.find((t) => t.value === value),
    [value]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return LEGAL_DOCUMENT_TYPES;
    const tokens = q.split(/\s+/).filter(Boolean);
    return LEGAL_DOCUMENT_TYPES.filter((item) => {
      const haystack = [
        item.label,
        item.shortCode,
        item.group,
        item.value.replace(/_/g, ' '),
        ...item.keywords,
      ]
        .join(' ')
        .toLowerCase();
      return tokens.every((tok) => haystack.includes(tok));
    });
  }, [query]);

  const grouped = useMemo(() => {
    const map = new Map<string, LegalDocumentTypeDef[]>();
    for (const item of filtered) {
      const list = map.get(item.group) || [];
      list.push(item);
      map.set(item.group, list);
    }
    return Array.from(map.entries());
  }, [filtered]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (open) {
      setTimeout(() => searchInputRef.current?.focus(), 10);
    }
  }, [open]);

  const selectItem = (nextVal: LegalDocumentCategoryValue) => {
    onChange(nextVal);
    setOpen(false);
    setQuery('');
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filtered[activeIndex];
      if (target) selectItem(target.value);
    }
  };

  return (
    <div ref={containerRef} className="relative space-y-2" onKeyDown={handleKeyDown}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-start text-sm rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg)] text-[var(--cg-fg)] hover:border-[var(--cg-ac)] transition-colors"
      >
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">
            {value === 'Other'
              ? t('settings.autoDetectOption')
              : selectedDef?.label || getLegalDocumentTypeLabel(value)}
          </div>
          <div className="text-[11px] text-[var(--cg-mu)] truncate">
            {value === 'Other'
              ? t('contracts.documentType')
              : selectedDef?.group || t('contracts.documentType')}{' '}
            · {LEGAL_DOCUMENT_TYPES.length}
          </div>
        </div>
        <ChevronDown
          className={`w-4 h-4 text-[var(--cg-mu)] shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {/* Quick-pick common document shortcuts */}
      <div className="flex flex-wrap gap-1.5">
        {POPULAR_SHORTCUTS.map((code) => {
          const def = LEGAL_DOCUMENT_TYPES.find((t) => t.value === code);
          if (!def) return null;
          const active = value === code;
          return (
            <button
              key={code}
              type="button"
              onClick={() => selectItem(code)}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                active
                  ? 'border-[var(--cg-ac)] bg-[var(--cg-mdb)] text-[var(--cg-ac)]'
                  : 'border-[var(--cg-bd)] text-[var(--cg-mu)] hover:bg-[var(--cg-bg)] hover:text-[var(--cg-fg)]'
              }`}
            >
              {code === 'Other' ? 'AUTO' : def.shortCode}
            </button>
          );
        })}
      </div>

      {open && (
        <div className="absolute z-40 inset-x-0 top-[54px] rounded-[var(--cg-radius)] border border-[var(--cg-bd)] bg-[var(--cg-bg2)] shadow-xl overflow-hidden">
          <div className="p-2 border-b border-[var(--cg-bd)] flex items-center gap-2 bg-[var(--cg-bg)]">
            <Search className="w-4 h-4 text-[var(--cg-mu)] shrink-0 ms-1" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('common.search')}
              className="w-full bg-transparent text-xs text-[var(--cg-fg)] placeholder:text-[var(--cg-mu)] focus:outline-none py-1"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="p-1 text-[var(--cg-mu)] hover:text-[var(--cg-fg)]"
                aria-label={t('common.clearFilters')}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="px-3 py-1.5 text-[11px] text-[var(--cg-mu)] border-b border-[var(--cg-bd)] flex items-center justify-between">
            <span>
              {filtered.length} / {LEGAL_DOCUMENT_TYPES.length}
            </span>
            <span className="font-mono">↑/↓ · ↵</span>
          </div>

          <div className="max-h-72 overflow-y-auto divide-y divide-[var(--cg-bd)]">
            {filtered.length === 0 ? (
              <div className="p-4 text-center space-y-2">
                <p className="text-xs text-[var(--cg-mu)]">
                  {t('common.noData')}
                </p>
                <button
                  type="button"
                  onClick={() => selectItem('Other')}
                  className="px-3 py-1.5 text-xs font-medium rounded-md border border-[var(--cg-bd)] text-[var(--cg-fg)] hover:bg-[var(--cg-bg)]"
                >
                  {t('settings.autoDetectOption')}
                </button>
              </div>
            ) : (
              grouped.map(([groupName, items]) => (
                <div key={groupName} className="py-1">
                  <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-[var(--cg-mu)] bg-[var(--cg-bg)]">
                    {groupName}
                  </div>
                  {items.map((item) => {
                    const flatIndex = filtered.indexOf(item);
                    const isSelected = item.value === value;
                    const isHighlighted = flatIndex === activeIndex;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onMouseEnter={() => setActiveIndex(flatIndex)}
                        onClick={() => selectItem(item.value)}
                        className={`w-full px-3 py-2 text-start text-xs flex items-center justify-between gap-2 transition-colors ${
                          isHighlighted
                            ? 'bg-[var(--cg-mdb)] text-[var(--cg-ac)]'
                            : 'text-[var(--cg-fg)] hover:bg-[var(--cg-bg)]'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-medium truncate">{item.label}</div>
                          <div className="text-[11px] text-[var(--cg-mu)] truncate">
                            {item.keywords.slice(0, 4).join(' · ')}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-[var(--cg-bd)] text-[var(--cg-mu)]">
                            {item.shortCode}
                          </span>
                          {isSelected && <Check className="w-3.5 h-3.5 text-[var(--cg-ac)]" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
