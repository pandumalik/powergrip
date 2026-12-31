import React, { useRef } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { cn } from '@/components/ui';
import { BAR_SIZE, type NavTab, type PageTab } from '@/utils/nav';
import { NAV_ITEMS, NavFooter, NavList } from './Sidebar';

// Every page can be in the bar, so all labels count for the width.
const PILL_LABELS = [...NAV_ITEMS.map((item) => item.label), 'More'];

interface BottomNavProps {
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  /** The first BAR_SIZE pages are in the bar, the rest under More. */
  order: PageTab[];
}

/** Floating navigation below `lg`: icons only, the active item also shows its label. */
export const BottomNav: React.FC<BottomNavProps> = ({ activeTab, setActiveTab, order }) => {
  const barRef = useRef<HTMLElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  const items = order.map((id) => NAV_ITEMS.find((item) => item.id === id)!);
  const mainItems = items.slice(0, BAR_SIZE);
  const moreItems = items.slice(BAR_SIZE);

  const selectFromMore = (tab: NavTab) => {
    moreRef.current?.hidePopover();
    setActiveTab(tab);
  };

  const renderItem = (label: string, Icon: React.ElementType, active: boolean, props: React.ComponentProps<'button'>) => {
    // Going from 0fr to 1fr animates to the content's own width.
    const reveal = cn(
      'grid transition-[grid-template-columns,opacity] duration-300 ease-nav',
      active ? 'grid-cols-[1fr] opacity-100' : 'grid-cols-[0fr] opacity-0',
    );
    return (
      <button
        key={label}
        type="button"
        aria-label={label}
        className={cn(
          'h-11 px-3 max-[359px]:px-2.5 grid items-center justify-items-center [&>*]:col-start-1 [&>*]:row-start-1',
          'rounded-full text-sm font-medium cursor-pointer transition-colors duration-300 ease-nav',
          active ? 'bg-brand-500/15 text-primary-fg' : 'text-fg-muted hover:text-fg hover:bg-surface-2',
        )}
        {...props}
      >
        {/* All labels stacked invisibly: every pill gets the widest one's width, so the bar never changes size. */}
        <span className="flex invisible" aria-hidden>
          <span className="w-5 shrink-0" />
          <span className={reveal}>
            <span className="grid overflow-hidden [&>*]:col-start-1 [&>*]:row-start-1">
              {PILL_LABELS.map((text) => (
                <span key={text} className="px-2">
                  {text}
                </span>
              ))}
            </span>
          </span>
        </span>
        <span className="flex items-center">
          <Icon className="w-5 h-5 shrink-0" aria-hidden />
          <span className={reveal}>
            <span className="overflow-hidden whitespace-nowrap">
              <span className="pl-2">{label}</span>
            </span>
          </span>
        </span>
      </button>
    );
  };

  return (
    <div data-bottom-nav className="lg:hidden">
      <div aria-hidden className="bottom-nav-blur fixed inset-x-0 bottom-0 z-30 h-28 pointer-events-none" />
      <nav
        ref={barRef}
        aria-label="Primary"
        className="glass fixed left-1/2 -translate-x-1/2 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 w-max flex items-center gap-1 max-[359px]:gap-0 p-1.5 rounded-full"
      >
        {mainItems.map(({ id, label, icon }) =>
          renderItem(label, icon, id === activeTab, {
            'aria-current': id === activeTab ? 'page' : undefined,
            onClick: () => setActiveTab(id),
          }),
        )}
        {renderItem('More', MoreHorizontal, !mainItems.some((item) => item.id === activeTab), {
          popoverTarget: 'more-pages',
        })}
      </nav>

      {/* Native popover: the browser closes it on Escape or an outside tap and returns focus. */}
      <div
        ref={moreRef}
        id="more-pages"
        popover="auto"
        // The popover is in the browser's top layer, so CSS cannot size it from the bar.
        onBeforeToggle={() => {
          if (barRef.current && moreRef.current) moreRef.current.style.width = `${barRef.current.offsetWidth}px`;
        }}
        className="glass fixed inset-auto left-1/2 -translate-x-1/2 bottom-[calc(max(0.75rem,env(safe-area-inset-bottom))+4.25rem)] m-0 p-2 rounded-2xl text-fg"
      >
        <nav aria-label="More pages" className="space-y-0.5">
          <NavList items={moreItems} activeTab={activeTab} onSelect={selectFromMore} />
        </nav>
        <div className="mt-2 pt-2 border-t border-line space-y-0.5">
          <NavFooter activeTab={activeTab} onSelect={selectFromMore} />
        </div>
      </div>
    </div>
  );
};
