import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, type LucideIcon } from 'lucide-react';
import { addDays, addMonths, clampDate, formatDate, monthDays, today, weekday } from '@/utils/calendar';
import { Button, IconButton } from './Button';
import { cn } from './cn';
import { Input } from './Field';
import { usePopup } from './usePopup';

export interface DateInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'min' | 'max'> {
  min?: string;
  max?: string;
}

/**
 * A native date field, so a date can still be typed, with our own calendar instead of the browser's.
 * `className` sizes the whole field.
 */
export const DateInput = React.forwardRef<HTMLInputElement, DateInputProps>(({ className, ...rest }, ref) => {
  const { min, max, required } = rest;
  const inputRef = useRef<HTMLInputElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const focusDay = useRef(false);
  /** The day the keyboard is on; its month is shown. `null` while closed. */
  const [cursor, setCursor] = useState<string | null>(null);
  useImperativeHandle(ref, () => inputRef.current!);

  const isOpen = cursor !== null;
  const place = usePopup(inputRef, popupRef, isOpen, { width: 296, roomNeeded: 372, maxHeight: 400 });
  const canEdit = !rest.disabled && !rest.readOnly;
  const now = today();
  const isAllowed = (day: string) => clampDate(day, min, max) === day;

  useEffect(() => {
    if (!cursor || !focusDay.current) return;
    focusDay.current = false;
    popupRef.current?.querySelector<HTMLElement>(`[data-day="${cursor}"]`)?.focus();
  }, [cursor]);

  const open = () => {
    if (!canEdit || isOpen || !inputRef.current) return;
    focusDay.current = true;
    setCursor(clampDate(inputRef.current.value || now, min, max));
    place();
    popupRef.current?.showPopover();
  };
  const close = () => popupRef.current?.hidePopover();

  const choose = (day: string) => {
    const input = inputRef.current;
    if (!input) return;
    close();
    // React only notices a value set through the browser's own setter.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, day);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };

  const handleGridKey = (e: React.KeyboardEvent) => {
    if (!cursor) return;
    const target = {
      ArrowLeft: () => addDays(cursor, -1),
      ArrowRight: () => addDays(cursor, 1),
      ArrowUp: () => addDays(cursor, -7),
      ArrowDown: () => addDays(cursor, 7),
      Home: () => addDays(cursor, -weekday(cursor)),
      End: () => addDays(cursor, 6 - weekday(cursor)),
      PageUp: () => addMonths(cursor, -1),
      PageDown: () => addMonths(cursor, 1),
    }[e.key];
    if (!target) return;
    e.preventDefault();
    focusDay.current = true;
    setCursor(clampDate(target(), min, max));
  };

  const jump = (label: string, icon: LucideIcon, months: number) => (
    <IconButton
      icon={icon}
      label={label}
      size="sm"
      onClick={() => cursor && setCursor(clampDate(addMonths(cursor, months), min, max))}
    />
  );

  return (
    <div
      className={className}
      onKeyDown={(e) => {
        if (isOpen && e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation(); // closes only the calendar, not the Modal around it
          close();
        } else if (e.target === inputRef.current && ([' ', 'F4'].includes(e.key) || (e.altKey && e.key === 'ArrowDown'))) {
          e.preventDefault(); // these open the browser's own calendar
          open();
        }
      }}
    >
      {/* On touch screens a tap anywhere opens the calendar; with a mouse the field itself is for typing. */}
      <div
        className="relative"
        onPointerDown={() => {
          wasOpen.current = isOpen;
        }}
        onClick={(e) => {
          if (e.target !== inputRef.current && !wasOpen.current) open();
        }}
      >
        <Input
          ref={inputRef}
          type="date"
          {...rest}
          className="date-input pr-10 [@media(pointer:coarse)]:pointer-events-none"
        />
        <button
          type="button"
          aria-label="Open calendar"
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          disabled={!canEdit}
          className="absolute right-1 top-1/2 -translate-y-1/2 p-2 rounded-md text-fg-muted hover:text-fg cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Calendar className="w-4 h-4" aria-hidden />
        </button>
      </div>

      <div
        ref={popupRef}
        popover="auto"
        role="dialog"
        aria-label="Choose a date"
        onToggle={(e) => {
          if (e.newState === 'closed') setCursor(null);
        }}
        onBlur={(e) => {
          if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close();
        }}
        className="popup-pane"
      >
        {cursor && (
          <div className="p-3 overflow-y-auto">
            <div className="flex items-center justify-between gap-1 mb-2">
              <span className="flex">
                {jump('Previous year', ChevronsLeft, -12)}
                {jump('Previous month', ChevronLeft, -1)}
              </span>
              <span aria-live="polite" className="text-sm font-semibold text-fg">
                {formatDate(cursor, { month: 'long', year: 'numeric' })}
              </span>
              <span className="flex">
                {jump('Next month', ChevronRight, 1)}
                {jump('Next year', ChevronsRight, 12)}
              </span>
            </div>
            <div className="grid grid-cols-7 text-center" onKeyDown={handleGridKey}>
              {monthDays(cursor).map((day, i) => (
                <React.Fragment key={day}>
                  {i === 0 &&
                    monthDays(cursor)
                      .slice(0, 7)
                      .map((d) => (
                        <span key={d} aria-hidden className="py-1.5 text-xs text-fg-subtle">
                          {formatDate(d, { weekday: 'short' }).slice(0, 2)}
                        </span>
                      ))}
                  <button
                    type="button"
                    data-day={day}
                    tabIndex={day === cursor ? 0 : -1}
                    aria-label={formatDate(day, { dateStyle: 'full' })}
                    aria-pressed={day === inputRef.current?.value}
                    aria-current={day === now ? 'date' : undefined}
                    disabled={!isAllowed(day)}
                    onClick={() => choose(day)}
                    className={cn(
                      'h-9 rounded-lg text-sm tabular-nums cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed',
                      day === inputRef.current?.value
                        ? 'bg-primary text-primary-on font-semibold'
                        : cn('enabled:hover:bg-fg/10', day.slice(0, 7) === cursor.slice(0, 7) ? 'text-fg' : 'text-fg-subtle'),
                      day === now && 'ring-1 ring-inset ring-line-strong',
                    )}
                  >
                    {Number(day.slice(8))}
                  </button>
                </React.Fragment>
              ))}
            </div>
            <div className="flex justify-between mt-2 pt-2 border-t border-line">
              {required ? (
                <span />
              ) : (
                <Button size="sm" variant="ghost" onClick={() => choose('')}>
                  Clear
                </Button>
              )}
              <Button size="sm" variant="ghost" disabled={!isAllowed(now)} onClick={() => choose(now)}>
                Today
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
DateInput.displayName = 'DateInput';
