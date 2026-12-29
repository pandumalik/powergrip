import React, { useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical, RotateCcw } from 'lucide-react';
import { Button, IconButton, cn } from '@/components/ui';
import { BAR_SIZE, DEFAULT_NAV_ORDER, moveItem, type PageTab } from '@/utils/nav';
import { NAV_ITEMS } from './Sidebar';

interface NavOrderEditorProps {
  order: PageTab[];
  onChange: (order: PageTab[]) => void;
}

/** Reorder the phone menu by dragging a handle (mouse or touch) or with the arrow buttons. */
export const NavOrderEditor: React.FC<NavOrderEditorProps> = ({ order, onChange }) => {
  const listRef = useRef<HTMLUListElement>(null);
  const topsRef = useRef(new Map<string, number>());
  const [dragging, setDragging] = useState<PageTab | null>(null);
  const [message, setMessage] = useState('');

  // Rows slide from their previous place to the new one.
  useLayoutEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const row of listRef.current?.children ?? []) {
      const { offsetTop, dataset } = row as HTMLElement;
      const before = topsRef.current.get(dataset.id!);
      if (before !== undefined && before !== offsetTop && !reduced) {
        row.animate([{ transform: `translateY(${before - offsetTop}px)` }, { transform: 'none' }], {
          duration: 200,
          easing: 'cubic-bezier(0.2, 0, 0, 1)',
        });
      }
      topsRef.current.set(dataset.id!, offsetTop);
    }
  }, [order]);

  const move = (id: PageTab, to: number) => {
    const next = moveItem(order, order.indexOf(id), to);
    if (next === order) return;
    onChange(next);
    const label = NAV_ITEMS.find((item) => item.id === id)?.label;
    setMessage(`${label}: position ${to + 1} of ${order.length}, ${to < BAR_SIZE ? 'in the bar' : 'under More'}`);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLUListElement>) => {
    if (!dragging) return;
    const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
    // offsetTop ignores the slide animation, so the target never flickers.
    const to = ([...e.currentTarget.children] as HTMLElement[]).findIndex(
      (row) => y >= row.offsetTop && y < row.offsetTop + row.offsetHeight,
    );
    if (to !== -1) move(dragging, to);
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-fg-muted">
        Choose the order of the menu on phones and tablets. The first {BAR_SIZE} pages are in the navigation bar and the
        rest are under More.
      </p>

      <ul
        ref={listRef}
        aria-label="Menu order"
        className="relative rounded-lg border border-line select-none"
        onPointerMove={handlePointerMove}
        onPointerUp={() => setDragging(null)}
        onPointerCancel={() => setDragging(null)}
      >
        {order.map((id, index) => {
          const { label, icon: Icon } = NAV_ITEMS.find((item) => item.id === id)!;
          const inBar = index < BAR_SIZE;
          return (
            <li
              key={id}
              data-id={id}
              className={cn(
                'flex items-center gap-1 h-12 pr-1 transition-colors duration-150',
                index > 0 && (index === BAR_SIZE ? 'border-t-2 border-line-strong' : 'border-t border-line'),
                dragging === id && 'bg-brand-500/10',
              )}
            >
              <span
                aria-hidden
                data-drag-handle
                className="h-full w-10 flex items-center justify-center shrink-0 touch-none cursor-grab active:cursor-grabbing text-fg-subtle"
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  // Captured on the list: a row loses its capture when React moves it.
                  listRef.current?.setPointerCapture(e.pointerId);
                  setDragging(id);
                }}
              >
                <GripVertical className="w-4 h-4" />
              </span>
              <Icon className={cn('w-4 h-4 shrink-0', inBar ? 'text-primary-fg' : 'text-fg-subtle')} aria-hidden />
              <span className="flex-1 min-w-0 pl-2">
                <span className="block text-sm font-medium text-fg truncate">{label}</span>
                <span className="block text-xs text-fg-subtle truncate">{inBar ? 'In the bar' : 'Under More'}</span>
              </span>
              {/* aria-disabled, not disabled: keyboard focus stays when a row reaches the end. */}
              <IconButton
                icon={ArrowUp}
                label={`Move ${label} up`}
                aria-disabled={index === 0}
                className="aria-disabled:opacity-40"
                onClick={() => move(id, index - 1)}
              />
              <IconButton
                icon={ArrowDown}
                label={`Move ${label} down`}
                aria-disabled={index === order.length - 1}
                className="aria-disabled:opacity-40"
                onClick={() => move(id, index + 1)}
              />
            </li>
          );
        })}
      </ul>
      <p className="sr-only" aria-live="polite">
        {message}
      </p>

      <Button variant="ghost" icon={RotateCcw} onClick={() => onChange(DEFAULT_NAV_ORDER)}>
        Reset to default order
      </Button>
    </div>
  );
};
