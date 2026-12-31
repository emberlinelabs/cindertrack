import { useEffect, useRef, useState, type FocusEvent, type PointerEvent } from 'react';

/** A finger that was lifted may still be about to press: the click comes a moment after it. */
export const lingers = 350;

/** True while somebody points at the list, touches it, or goes through it with the keyboard: then nothing in it may move. */
export function useHold() {
  const [isHeld, setHeld] = useState(false);
  const by = useRef({ mouse: false, finger: false, keys: false });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const set = (part: Partial<typeof by.current>) => {
    Object.assign(by.current, part);
    setHeld(Object.values(by.current).some(Boolean));
  };
  const letGo = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => set({ finger: false }), lingers);
  };
  useEffect(() => {
    // Whoever has left the page points at nothing, wherever the pointer lies.
    const left = () => {
      if (document.visibilityState === 'hidden') set({ mouse: false, finger: false, keys: false });
    };
    document.addEventListener('visibilitychange', left);
    return () => {
      document.removeEventListener('visibilitychange', left);
      clearTimeout(timer.current);
    };
  }, []);

  return {
    isHeld,
    hands: {
      onPointerEnter: (event: PointerEvent) => event.pointerType === 'mouse' && set({ mouse: true }),
      onPointerMove: (event: PointerEvent) => event.pointerType === 'mouse' && !by.current.mouse && set({ mouse: true }),
      onPointerLeave: (event: PointerEvent) => event.pointerType === 'mouse' && set({ mouse: false }),
      onTouchStart: () => {
        clearTimeout(timer.current);
        set({ finger: true });
      },
      onTouchEnd: letGo,
      onTouchCancel: letGo,
      // It rolls on after the finger has gone.
      onScroll: () => by.current.finger && letGo(),
      // A press with the mouse leaves the focus on the line, and says nothing about where one looks.
      onFocus: (event: FocusEvent) => (event.target as HTMLElement).matches(':focus-visible') && set({ keys: true }),
      onBlur: (event: FocusEvent) => !event.currentTarget.contains(event.relatedTarget) && set({ keys: false }),
    },
  };
}
