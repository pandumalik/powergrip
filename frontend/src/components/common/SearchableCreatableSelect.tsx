import React, { useState, useRef, useEffect, useId } from 'react';
import { ChevronDown, Check, Plus, Search, X } from 'lucide-react';
import { cn } from '@/components/ui';

interface SearchableCreatableSelectProps {
  value: string;
  onChange: (value: string) => void;
  onCreate?: (newOption: string) => void;
  options: string[];
  placeholder?: string;
  createLabel?: string;
  className?: string;
  disabled?: boolean;
  /** id for the trigger button, so a <Field> label can point at it. */
  id?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
  /** Placeholder for the search box inside the popover. */
  searchPlaceholder?: string;
  /** Text shown when nothing matches. */
  emptyLabel?: string;
}

export const SearchableCreatableSelect: React.FC<SearchableCreatableSelectProps> = ({
  value,
  onChange,
  onCreate,
  options,
  placeholder = 'Select or search…',
  createLabel = 'Create new category',
  className = '',
  disabled = false,
  id,
  'aria-describedby': describedBy,
  'aria-invalid': invalid,
  searchPlaceholder = 'Search or type new industry…',
  emptyLabel = 'No matching categories found.',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const focusTimerRef = useRef<number | null>(null);
  const listId = useId();

  useEffect(() => {
    if (disabled && isOpen) {
      setIsOpen(false);
      setQuery('');
    }
  }, [disabled, isOpen]);

  useEffect(() => {
    return () => {
      if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current);
    };
  }, []);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Merge options with value if value is a custom newly typed string
  const allOptions = value && !options.includes(value) ? [value, ...options] : options;

  const filtered = allOptions.filter((opt) => opt.toLowerCase().includes(query.toLowerCase().trim()));

  const exactMatch = allOptions.some((opt) => opt.toLowerCase() === query.toLowerCase().trim());

  const showCreateOption = query.trim().length > 0 && !exactMatch;

  const closeAndReturnFocus = () => {
    setIsOpen(false);
    setQuery('');
    triggerRef.current?.focus();
  };

  const handleSelect = (item: string) => {
    onChange(item);
    closeAndReturnFocus();
  };

  const handleCreate = () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    if (onCreate) {
      onCreate(trimmed);
    }
    onChange(trimmed);
    closeAndReturnFocus();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isOpen) {
      if (e.key === 'ArrowDown' || e.key === 'Enter') {
        setIsOpen(true);
      }
      return;
    }

    const totalItems = filtered.length + (showCreateOption ? 1 : 0);

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev + 1) % Math.max(1, totalItems));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev - 1 + totalItems) % Math.max(1, totalItems));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (showCreateOption && highlightedIndex === filtered.length) {
        handleCreate();
      } else if (filtered[highlightedIndex]) {
        handleSelect(filtered[highlightedIndex]);
      } else if (showCreateOption) {
        handleCreate();
      }
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      closeAndReturnFocus();
    }
  };

  const optionId = (index: number) => `${listId}-opt-${index}`;

  return (
    <div ref={containerRef} className={cn('relative', className)}>
      {/* Trigger */}
      <button
        ref={triggerRef}
        type="button"
        id={id}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listId : undefined}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        onClick={() => {
          if (disabled) return;
          const next = !isOpen;
          setIsOpen(next);
          if (next) {
            if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current);
            focusTimerRef.current = window.setTimeout(() => inputRef.current?.focus(), 50);
          }
        }}
        className={cn(
          'w-full h-10 sm:h-9 rounded-lg border bg-surface px-3 text-sm text-left cursor-pointer',
          'flex items-center justify-between gap-2 transition-colors duration-150',
          'disabled:opacity-60 disabled:cursor-not-allowed',
          isOpen ? 'border-ring ring-2 ring-ring/30' : 'border-line-strong hover:border-fg-subtle',
          invalid && 'border-danger',
        )}
      >
        <span className={cn('truncate', value ? 'text-fg' : 'text-fg-subtle')}>{value || placeholder}</span>
        <ChevronDown
          className={cn('w-4 h-4 text-fg-subtle shrink-0 transition-transform duration-150', isOpen && 'rotate-180')}
          aria-hidden
        />
      </button>

      {/* Popover */}
      {isOpen && !disabled && (
        <div className="absolute z-50 left-0 right-0 mt-1 bg-surface border border-line rounded-lg shadow-overlay overflow-hidden">
          <div className="px-3 border-b border-line flex items-center gap-2">
            <Search className="w-4 h-4 text-fg-subtle shrink-0" aria-hidden />
            <input
              ref={inputRef}
              type="text"
              role="combobox"
              aria-label={searchPlaceholder}
              aria-expanded
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={
                highlightedIndex < filtered.length + (showCreateOption ? 1 : 0) ? optionId(highlightedIndex) : undefined
              }
              placeholder={searchPlaceholder}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setHighlightedIndex(0);
              }}
              onKeyDown={handleKeyDown}
              className="w-full h-10 bg-transparent text-sm text-fg placeholder:text-fg-subtle border-0 focus:ring-0"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="p-1 -m-1 rounded text-fg-subtle hover:text-fg cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden />
              </button>
            )}
          </div>

          <div id={listId} role="listbox" className="max-h-56 overflow-y-auto py-1">
            {filtered.map((item, index) => {
              const isSelected = item === value;
              const isHighlighted = index === highlightedIndex;
              return (
                <div
                  key={item}
                  id={optionId(index)}
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => handleSelect(item)}
                  onMouseEnter={() => setHighlightedIndex(index)}
                  className={cn(
                    'px-3 py-2 text-sm flex items-center justify-between gap-2 cursor-pointer transition-colors',
                    isHighlighted ? 'bg-surface-2 text-fg' : 'text-fg-muted',
                  )}
                >
                  <span className="truncate">{item}</span>
                  {isSelected && <Check className="w-4 h-4 text-primary-fg shrink-0" aria-hidden />}
                </div>
              );
            })}

            {showCreateOption && (
              <div
                id={optionId(filtered.length)}
                role="option"
                aria-selected={false}
                onClick={handleCreate}
                onMouseEnter={() => setHighlightedIndex(filtered.length)}
                className={cn(
                  'px-3 py-2 text-sm flex items-center gap-2 cursor-pointer transition-colors text-primary-fg',
                  filtered.length > 0 && 'border-t border-line',
                  highlightedIndex === filtered.length && 'bg-surface-2',
                )}
              >
                <Plus className="w-4 h-4 shrink-0" aria-hidden />
                <span className="truncate">
                  {createLabel}: <span className="font-medium">“{query.trim()}”</span>
                </span>
              </div>
            )}

            {filtered.length === 0 && !showCreateOption && (
              <div className="px-3 py-4 text-sm text-center text-fg-subtle">{emptyLabel}</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
