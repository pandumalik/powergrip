import React, { useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { arrangeOptions, type SelectOption } from '@/utils/options';
import { cn } from './cn';
import { control } from './Field';
import { usePopup } from './usePopup';

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  /** Lists the options as written instead of from A to Z. */
  keepOrder?: boolean;
}

const OPEN_KEYS = ['Enter', ' ', 'ArrowDown', 'ArrowUp', 'F4'];

/**
 * A native select whose list is replaced by a searchable one. The select itself stays: it shows the value,
 * carries the label and `required`, and fires the change event, so it is used like any other select.
 */
export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, children, keepOrder, ...rest }, ref) => {
    const selectRef = useRef<HTMLSelectElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const searchRef = useRef<HTMLInputElement>(null);
    const wasOpen = useRef(false);
    const listId = useId();
    // shortcut: read when the list opens; options that load while it is open show the next time
    const [options, setOptions] = useState<SelectOption[] | null>(null);
    const [query, setQuery] = useState('');
    const [active, setActive] = useState(0);
    useImperativeHandle(ref, () => selectRef.current!);

    const isOpen = options !== null;
    const shown = arrangeOptions(options ?? [], query, keepOrder);
    const optionId = (index: number) => `${listId}-${index}`;

    const place = usePopup(selectRef, listRef, isOpen, { roomNeeded: 320, maxHeight: 384 });

    useEffect(() => {
      if (isOpen) document.getElementById(optionId(active))?.scrollIntoView({ block: 'nearest' });
    });

    const open = () => {
      const select = selectRef.current;
      if (!select || select.disabled) return;
      const next = [...select.options].filter((o) => !o.disabled).map((o) => ({ value: o.value, label: o.text }));
      setOptions(next);
      setQuery('');
      setActive(Math.max(0, arrangeOptions(next, '', keepOrder).findIndex((o) => o.value === select.value)));
      select.focus({ preventScroll: true }); // gets the focus back when the list closes
      place();
      listRef.current?.showPopover();
      // On touch screens the keyboard would cover the list before anyone asked to search.
      if (!window.matchMedia('(pointer: coarse)').matches) searchRef.current?.focus({ preventScroll: true });
    };
    const close = () => listRef.current?.hidePopover();

    const choose = (option?: SelectOption) => {
      const select = selectRef.current;
      if (!option || !select) return;
      close();
      if (select.value === option.value) return;
      select.value = option.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
      if (!isOpen) {
        if (OPEN_KEYS.includes(e.key)) {
          e.preventDefault();
          open();
        }
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (shown.length) setActive((active + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        choose(shown[active]);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation(); // closes only the list, not the Modal around it
        close();
      } else if (e.key === 'Tab') {
        close();
      }
    };

    return (
      <div onKeyDown={handleKeyDown}>
        {/* Clicks land here instead of on the select, which would open the browser's own list. */}
        <div
          className={cn('group relative', rest.disabled ? 'cursor-not-allowed' : 'cursor-pointer')}
          onPointerDown={() => {
            wasOpen.current = isOpen;
          }}
          onClick={(e) => {
            if (e.target !== selectRef.current && !wasOpen.current) open();
          }}
        >
          <select
            ref={selectRef}
            className={cn(
              control,
              'h-10 sm:h-9 pl-3 pr-9 appearance-none pointer-events-none',
              !rest.disabled && 'group-hover:border-fg-subtle',
              className,
            )}
            {...rest}
          >
            {children}
          </select>
          <ChevronDown className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-subtle" aria-hidden />
        </div>

        <div
          ref={listRef}
          popover="auto"
          onToggle={(e) => {
            if (e.newState === 'closed') setOptions(null);
          }}
          className="popup-pane"
        >
          <div className="flex items-center gap-2 px-3 border-b border-line shrink-0">
            <Search className="w-4 h-4 text-fg-subtle shrink-0" aria-hidden />
            <input
              ref={searchRef}
              type="text"
              role="combobox"
              aria-label="Search options"
              aria-expanded={isOpen}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={shown.length ? optionId(active) : undefined}
              autoComplete="off"
              placeholder="Search…"
              value={query}
              onChange={(e) => {
                e.stopPropagation(); // not a change of the form around it
                setQuery(e.target.value);
                setActive(0);
              }}
              className="w-full h-10 bg-transparent text-base sm:text-sm text-fg placeholder:text-fg-subtle border-0 outline-none focus:ring-0"
            />
          </div>
          <div id={listId} role="listbox" aria-label="Options" className="flex-1 min-h-0 overflow-y-auto p-1">
            {shown.map((option, index) => {
              const isSelected = option.value === selectRef.current?.value;
              return (
                <div
                  key={option.value}
                  id={optionId(index)}
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => choose(option)}
                  onMouseMove={() => setActive(index)}
                  className={cn(
                    'flex items-center justify-between gap-2 min-h-9 [@media(pointer:coarse)]:min-h-11 px-2.5 py-1.5 rounded-lg text-sm cursor-pointer',
                    index === active && 'bg-fg/10',
                    isSelected && 'font-medium',
                  )}
                >
                  <span className="min-w-0 break-words">{option.label}</span>
                  {isSelected && <Check className="w-4 h-4 text-primary-fg shrink-0" aria-hidden />}
                </div>
              );
            })}
            {isOpen && shown.length === 0 && (
              <p role="status" className="px-3 py-4 text-sm text-center text-fg-subtle">
                Nothing matches your search.
              </p>
            )}
          </div>
        </div>
      </div>
    );
  },
);
Select.displayName = 'Select';
