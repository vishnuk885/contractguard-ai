import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  'MSA',
  'NDA',
  'SaaS_Subscription',
  'DPA',
  'Employment',
  'Commercial_Lease',
];

export function DocumentTypeSearchSelect({ value, onChange }: DocumentTypeSearchSelectProps) {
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
        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-sm rounded-lg border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#070B1E] text-[#0B1230] dark:text-[#F1F5FD] hover:border-[#246BFD] dark:hover:border-[#19D5E8] transition-colors"
      >
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">
            {selectedDef?.label || getLegalDocumentTypeLabel(value)}
          </div>
          <div className="text-[11px] text-[#5A6786] dark:text-[#96A7CC] truncate">
            {selectedDef?.group || 'Legal Document'} · {LEGAL_DOCUMENT_TYPES.length} legal types
          </div>
        </div>
        <ChevronDown
          className={`w-4 h-4 text-[#5A6786] dark:text-[#96A7CC] shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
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
                  ? 'border-[#246BFD] bg-[#246BFD]/10 text-[#246BFD] dark:border-[#19D5E8] dark:bg-[#19D5E8]/15 dark:text-[#19D5E8]'
                  : 'border-[#E2E8F4] dark:border-[#1E2A4A] text-[#5A6786] dark:text-[#96A7CC] hover:bg-[#EDF1FA] dark:hover:bg-[#15204B]'
              }`}
            >
              {def.shortCode}
            </button>
          );
        })}
      </div>

      {open && (
        <div className="absolute z-40 left-0 right-0 top-[54px] rounded-xl border border-[#E2E8F4] dark:border-[#1E2A4A] bg-white dark:bg-[#0F1738] shadow-xl overflow-hidden">
          <div className="p-2 border-b border-[#E2E8F4] dark:border-[#1E2A4A] flex items-center gap-2 bg-[#F5F7FC] dark:bg-[#15204B]">
            <Search className="w-4 h-4 text-[#5A6786] dark:text-[#96A7CC] shrink-0 ml-1" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search legal/contract type (e.g. NDA, GDPR, SaaS, Lease, M&A, POA)..."
              className="w-full bg-transparent text-xs text-[#0B1230] dark:text-[#F1F5FD] placeholder:text-[#5A6786] focus:outline-none py-1"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="p-1 text-[#5A6786] hover:text-[#0B1230] dark:hover:text-white"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="px-3 py-1.5 text-[11px] text-[#5A6786] dark:text-[#96A7CC] border-b border-[#E2E8F4] dark:border-[#1E2A4A] flex items-center justify-between">
            <span>
              Showing {filtered.length} of {LEGAL_DOCUMENT_TYPES.length} document types
            </span>
            <span className="font-mono">Up/Down · Enter</span>
          </div>

          <div className="max-h-72 overflow-y-auto divide-y divide-[#E2E8F4] dark:divide-[#1E2A4A]">
            {filtered.length === 0 ? (
              <div className="p-4 text-center space-y-2">
                <p className="text-xs text-[#5A6786] dark:text-[#96A7CC]">
                  No exact match for &ldquo;{query}&rdquo;.
                </p>
                <button
                  type="button"
                  onClick={() => selectItem('Other')}
                  className="px-3 py-1.5 text-xs font-medium rounded-md border border-[#E2E8F4] dark:border-[#1E2A4A] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B]"
                >
                  Use &ldquo;Other Legal / Contract Document&rdquo;
                </button>
              </div>
            ) : (
              grouped.map(([groupName, items]) => (
                <div key={groupName} className="py-1">
                  <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-[#5A6786] dark:text-[#96A7CC] bg-[#F5F7FC] dark:bg-[#070B1E]">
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
                        className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                          isHighlighted
                            ? 'bg-[#246BFD]/10 dark:bg-[#246BFD]/20 text-[#246BFD] dark:text-[#F1F5FD]'
                            : 'text-[#0B1230] dark:text-[#F1F5FD] hover:bg-[#F5F7FC] dark:hover:bg-[#15204B]'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-medium truncate">{item.label}</div>
                          <div className="text-[11px] text-[#5A6786] dark:text-[#96A7CC] truncate">
                            {item.keywords.slice(0, 4).join(' · ')}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-[#E2E8F4] dark:border-[#1E2A4A] text-[#5A6786] dark:text-[#96A7CC]">
                            {item.shortCode}
                          </span>
                          {isSelected && <Check className="w-3.5 h-3.5 text-[#246BFD] dark:text-[#19D5E8]" />}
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
