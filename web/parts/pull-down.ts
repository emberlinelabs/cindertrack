import { isPhone } from '../frame/width.ts';
import { glideOut } from './glide.ts';

/** So far a finger goes before the sheet comes along: less may still be a press. */
const undecided = 6;
/** So much of its height pulled down closes it. */
const most = 0.4;
/** Pixels in a millisecond: faster than this is a flick, which says by itself where the sheet shall go. */
const flick = 0.4;
/** So long after the last move a finger has come to rest, and flicks no more. */
const rested = 50;

/**
 * On a phone the sheet follows a finger that pulls it down, from its handle or from what is in it where that is at its top, and is closed or goes back when it
 * is let go. Gives back what ends the listening. It hears touches and no pointers: only a `touchmove` that is held back keeps the browser from scrolling, and
 * Safari heeds only who listens from the beginning.
 */
export function pullsDown(sheet: HTMLElement, close: () => void): () => void {
  let hand: { id: number; x: number; y: number; from: number; at: number; speed: number; when: number; isPull: boolean } | null = null;
  let going: Animation | null = null;
  const leave = () => {
    hand = null;
    going?.cancel();
    going = null;
    sheet.style.translate = sheet.style.transition = '';
  };
  /** What the finger came down on was drawn anew meanwhile: the end of the touch is told to the old one alone, which is no longer in the sheet. */
  const isLost = ({ target }: Event) => { if (!sheet.contains(target as Node)) leave(); };
  const isAtTop = (from: Element) => {
    for (let one: Element | null = from; one; one = one === sheet ? null : one.parentElement) if (one.scrollTop > 0) return false;
    return true;
  };
  const ends = new AbortController();
  const active = { signal: ends.signal, passive: false };

  sheet.addEventListener('touchstart', ({ touches, target, timeStamp }) => {
    if (touches.length > 1) return leave();
    const from = target as Element;
    if (!isPhone() || from.closest('[popover], dialog') !== sheet || from.closest('input, textarea, select, [role="slider"]') || !isAtTop(from)) return;
    for (const end of ['touchend', 'touchcancel']) from.addEventListener(end, isLost, { signal: ends.signal });
    const { identifier: id, clientX: x, clientY: y } = touches[0]!;
    hand = { id, x, y, from: 0, at: 0, speed: 0, when: timeStamp, isPull: false };
  }, { signal: ends.signal, passive: true });
  sheet.addEventListener('touchmove', (event) => {
    const touch = hand && [...event.touches].find(({ identifier }) => identifier === hand!.id);
    if (!hand || !touch) return;
    const [x, y] = [touch.clientX - hand.x, touch.clientY - hand.y];
    if (!hand.isPull) {
      // The first move decides: one that is not held back belongs to the browser.
      if (y <= Math.abs(x)) { if (Math.hypot(x, y) > 2) hand = null; return; }
      if (!event.cancelable) { hand = null; return; }
      event.preventDefault();
      if (y < undecided) return;
      // It may still be on its way: it goes on from where it is seen, without a jump.
      const seen = sheet.getBoundingClientRect().top;
      sheet.style.transition = 'none';
      sheet.style.translate = '0 0';
      const from = Math.max(0, seen - sheet.getBoundingClientRect().top);
      sheet.style.translate = `0 ${from}px`;
      Object.assign(hand, { isPull: true, y: touch.clientY, from, at: from, when: event.timeStamp });
      return;
    }
    event.preventDefault();
    const at = Math.max(0, hand.from + y);
    if (event.timeStamp > hand.when) hand.speed = (at - hand.at) / (event.timeStamp - hand.when);
    Object.assign(hand, { at, when: event.timeStamp });
    sheet.style.translate = `0 ${at}px`;
  }, active);
  sheet.addEventListener('touchend', (event) => {
    if (!hand || ![...event.changedTouches].some(({ identifier }) => identifier === hand!.id)) return;
    const { at, isPull } = hand;
    const speed = event.timeStamp - hand.when > rested ? 0 : hand.speed;
    if (!isPull) { hand = null; return; }
    // It is no press on what lies under it.
    event.preventDefault();
    leave();
    if (speed <= flick && (at <= sheet.offsetHeight * most || speed <= -flick)) return;
    // Safari takes what closes off the page at once, so there it goes first. Elsewhere both in the same breath: it leaves from under the finger by its own style.
    going = CSS.supports('overlay', 'auto') ? null : glideOut(sheet, at);
    if (!going) return close();
    sheet.inert = true;
    // Called off, it was closed in another way.
    going.finished.then(close, () => {});
  }, active);
  sheet.addEventListener('touchcancel', leave, { signal: ends.signal });
  // Closed in another way while a finger holds it, it still leaves as ever.
  sheet.addEventListener('beforetoggle', leave, { signal: ends.signal });
  return () => ends.abort();
}
