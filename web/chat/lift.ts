import { glideFrom } from '../parts/glide.ts';

/** A finger rests so long before it lifts a line: until then it may still want to scroll. */
const rests = 250;
/** So far a finger may tremble while it rests, and so far a mouse goes before it is more than a press. */
const trembles = 8;
const drags = 4;

const watched = new WeakSet<HTMLElement>();
/** While a line is lifted the finger moves that and not the page. It listens from the beginning: Safari does not heed one that is added when the finger is down. */
export function staysUnder(list: HTMLElement): void {
  if (watched.has(list)) return;
  watched.add(list);
  list.addEventListener('touchmove', (event) => { if (list.dataset.lifting !== undefined) event.preventDefault(); }, { passive: false });
}
/** So many lines were lifted: one that settles leaves the one that was taken up again alone. */
let lifts = 0;

/** The next press is the end of a drag and no press on the words. `isDown`: the hand has not let go yet. */
function swallowPress(isDown: boolean): void {
  const noPress = (event: Event) => { event.preventDefault(); event.stopPropagation(); };
  const over = () => setTimeout(() => window.removeEventListener('click', noPress, true), 50);
  window.addEventListener('click', noPress, { capture: true, once: true });
  if (isDown) for (const name of ['pointerup', 'pointercancel']) window.addEventListener(name, over, { once: true });
  else over();
}

export interface Standing { top: number; high: number }
/** Which place a line takes that is moved by `by`: that of a neighbour, once its edge is past the middle of it. Before `first` there is none. */
export function placeAt(lines: Standing[], from: number, by: number, first: number): number {
  const { top, high } = lines[from]!;
  let to = from;
  while (to + 1 < lines.length && top + high + by > lines[to + 1]!.top + lines[to + 1]!.high / 2) to += 1;
  while (to > first && top + by < lines[to - 1]!.top + lines[to - 1]!.high / 2) to -= 1;
  return to;
}

/**
 * Begins with the press on a line of `list`. The line follows the hand, the others make room, and it settles where it is let go of.
 * `drop` gets its new place among the lines, and has drawn them in it when it comes back.
 */
export function lift(press: PointerEvent, list: HTMLElement, line: HTMLElement, first: number, drop: (to: number) => void): void {
  if (press.button !== 0 || !press.isPrimary || (press.target as Element).closest('button, a, input, textarea, .over, dialog')) return;
  const isFinger = press.pointerType === 'touch';
  const lines = [...list.children] as HTMLElement[];
  const from = lines.indexOf(line);
  const ends = new AbortController();
  const { signal } = ends;
  const mine = String(++lifts);
  let standing: Standing[] | null = null;
  let to = from;
  let y = press.clientY;

  const follow = () => {
    if (!standing) return;
    const [{ top }, last, its] = [standing[first]!, standing.at(-1)!, standing[from]!];
    const by = Math.min(last.top + last.high - its.top - its.high, Math.max(top - its.top, y - press.clientY));
    to = placeAt(standing, from, by, first);
    line.style.translate = `0 ${by}px`;
    const room = from + 1 < standing.length ? standing[from + 1]!.top - its.top : its.top + its.high - standing[from - 1]!.top - standing[from - 1]!.high;
    for (const [at, other] of lines.entries()) if (other !== line) other.style.translate = at > from && at <= to ? `0 ${-room}px` : at < from && at >= to ? `0 ${room}px` : '';
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const begin = () => {
    if (!line.isConnected) return end('left');
    for (const one of lines) for (const still of one.getAnimations()) still.finish();
    standing = lines.map((one) => { const { top, height } = one.getBoundingClientRect(); return { top, high: height }; });
    list.dataset.lifting = '';
    line.dataset.lifted = mine;
    follow();
  };
  const end = (how: 'dropped' | 'taken back' | 'left') => {
    clearTimeout(timer);
    ends.abort();
    if (!standing) return;
    if (how !== 'left') swallowPress(how === 'taken back');
    const seen = lines.map((one) => one.getBoundingClientRect().top);
    delete list.dataset.lifting;
    for (const one of lines) one.style.translate = '';
    // One of them was sent or taken back meanwhile: the places are not those the hand saw.
    const isSame = list.children.length === lines.length && lines.every((one, at) => list.children[at] === one);
    if (how === 'dropped' && isSame && to !== from) drop(to);
    const settles = lines.map((one, at) => (one.isConnected ? glideFrom(one, seen[at]! - one.getBoundingClientRect().top) : null));
    void (settles[from]?.finished ?? Promise.resolve()).catch(() => {}).then(() => { if (line.dataset.lifted === mine) delete line.dataset.lifted; });
  };

  if (isFinger) timer = setTimeout(begin, rests);
  window.addEventListener('pointermove', (event) => {
    if (event.pointerId !== press.pointerId) return;
    // Let go of outside of the window, where nobody told us.
    if (!isFinger && event.buttons === 0) return end('left');
    y = event.clientY;
    const far = Math.hypot(event.clientX - press.clientX, y - press.clientY);
    if (standing) follow();
    else if (isFinger ? far > trembles : far > drags) { if (isFinger) end('left'); else begin(); }
  }, { signal });
  window.addEventListener('pointerup', (event) => event.pointerId === press.pointerId && end('dropped'), { signal });
  window.addEventListener('pointercancel', (event) => event.pointerId === press.pointerId && end('left'), { signal });
  window.addEventListener('blur', () => end('left'), { signal });
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !standing) return;
    event.preventDefault();
    event.stopPropagation();
    end('taken back');
  }, { signal, capture: true });
  // Android would open its menu.
  if (isFinger) line.addEventListener('contextmenu', (event) => event.preventDefault(), { signal });
}
