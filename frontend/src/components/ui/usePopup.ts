import { useEffect, type RefObject } from 'react';

interface PopupSize {
  /** Pixels; without it the popup is as wide as its field. */
  width?: number;
  /** Opens upwards when there is less room than this below the field and more above it. */
  roomNeeded: number;
  maxHeight: number;
}

/**
 * Keeps a popover next to its field while it is open. It is in the browser's top layer, where a modal
 * cannot cut it off and CSS cannot place it. Call the returned function just before showing it.
 */
export function usePopup(
  fieldRef: RefObject<HTMLElement | null>,
  popupRef: RefObject<HTMLElement | null>,
  isOpen: boolean,
  { width: fixedWidth, roomNeeded, maxHeight }: PopupSize,
): () => void {
  const place = () => {
    const popup = popupRef.current;
    const field = fieldRef.current?.getBoundingClientRect();
    if (!popup || !field) return;
    const screen = document.documentElement;
    const below = screen.clientHeight - field.bottom;
    const upwards = below < roomNeeded && field.top > below;
    const width = Math.min(fixedWidth ?? Math.max(field.width, 224), screen.clientWidth - 16);
    popup.style.width = `${width}px`;
    popup.style.left = `${Math.max(8, Math.min(field.left, screen.clientWidth - width - 8))}px`;
    popup.style.top = upwards ? 'auto' : `${field.bottom + 4}px`;
    popup.style.bottom = upwards ? `${screen.clientHeight - field.top + 4}px` : 'auto';
    popup.style.maxHeight = `${Math.min(maxHeight, (upwards ? field.top : below) - 12)}px`;
  };

  useEffect(() => {
    if (!isOpen) return;
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [isOpen]);

  return place;
}
