import { useEffect, type RefObject } from 'react';

interface PopupSize {
  width?: number;
  roomNeeded: number;
  maxHeight: number;
}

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
