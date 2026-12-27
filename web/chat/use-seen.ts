import { useEffect, useRef, type RefObject } from 'react';
import { isLeftUnseen, unseenLeft } from '../list/unseen.ts';
import { act } from '../live/act.ts';

const near = 80;

/** Tells the core that a chat was read: when its end is in view, in a window the person is working in. */
export function useSeen({ chatId, box, isUnread, isNearEnd }: { chatId: string; box: RefObject<HTMLElement | null>; isUnread: boolean; /** Another value: it may be in view now without a hand having moved the page. */ isNearEnd: boolean }): void {
  const isTold = useRef(false);
  // Marked as unread by hand while it stands here, it stays so until it was left.
  useEffect(() => () => unseenLeft(chatId), [chatId]);
  useEffect(() => {
    const it = box.current;
    // What comes later is news again.
    if (!isUnread) isTold.current = false;
    if (!isUnread || !it) return;
    let frame = 0;
    const look = () => {
      cancelAnimationFrame(frame);
      // A frame later the page stands where it is meant to: an unread chat opens at what was asked last.
      frame = requestAnimationFrame(() => {
        // The goals and what runs come under the last answer, and may be long: who has read the answer has read the chat.
        const under = it.querySelector<HTMLElement>('[data-row="last"]')?.offsetHeight ?? 0;
        const isInView = it.clientHeight > 0 && it.scrollHeight - under - it.clientHeight - it.scrollTop <= near;
        if (isTold.current || isLeftUnseen(chatId) || !isInView || document.visibilityState !== 'visible' || !document.hasFocus()) return;
        isTold.current = true;
        // Refused, it is tried again the next time something moves.
        act({ type: 'seen', chatId }).catch(() => (isTold.current = false));
      });
    };
    look();
    // On a phone the talk has no height while another area stands before it.
    const resized = new ResizeObserver(look);
    resized.observe(it);
    it.addEventListener('scroll', look, { passive: true });
    window.addEventListener('focus', look);
    document.addEventListener('visibilitychange', look);
    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
      it.removeEventListener('scroll', look);
      window.removeEventListener('focus', look);
      document.removeEventListener('visibilitychange', look);
    };
  }, [chatId, box, isUnread, isNearEnd]);
}
