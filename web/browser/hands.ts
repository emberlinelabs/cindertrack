// What a mouse, fingers, keys and an input method do over the picture of a page, as the page is told of it.

import type { Hand } from '../../protocol/browser.ts';
import { toPage, touch, untouched, zoomed, type Point, type Touching, type View } from './point.ts';

const isMac = /Mac|iPhone|iPad/.test(navigator.userAgent);
const buttons = ['left', 'middle', 'right'] as const;
/** Letters that mean the same in every page with the command key. The others stay with the app and the browser around it. */
const commands = /^(?:a|z|y|Backspace|Delete|Enter|Home|End|Arrow(?:Left|Right|Up|Down))$/i;
const modifiers = new Set(['Shift', 'Alt', 'Control']);
/** Presses this close together, in time and on the screen, are one double press. */
const quick = 400;
const near = 5;
/** Of a scroll with a finger that was let go of, what is left after each millisecond. */
const slows = 0.996;

export interface HandParts {
  /** Hears everything that is pressed and moved. */
  box: HTMLElement;
  /** Unseen. It has the focus while one writes into the page: keyboards of phones and input methods need a field. */
  field: HTMLTextAreaElement;
  view(): View | null;
  setView(view: View): void;
  /** Whether the page hears the hands now. */
  mayTouch(): boolean;
  say(hand: Hand): void;
  /** Set while the person points at something instead: nothing goes to the page. `isOver`: here it was pressed. */
  pointing(): ((place: Point, isOver: boolean, byFinger: boolean) => void) | null;
  /** ⌘L, as in every browser: the way out for who has no mouse. */
  toAddress(): void;
}

/** Gives back what ends it. */
export function hearHands(parts: HandParts): () => void {
  const { box, field } = parts;
  const over = new AbortController();
  const { signal } = over;
  const active = { signal, passive: false } as const;
  const say = (hand: Hand) => void (parts.mayTouch() && parts.say(hand));

  const inBox = ({ clientX, clientY }: { clientX: number; clientY: number }): Point => {
    const { left, top } = box.getBoundingClientRect();
    return { x: clientX - left, y: clientY - top };
  };
  /** Also from beside the picture: what is dragged out of it stays at its edge. */
  const nearest = (view: View, point: Point): Point => {
    const { page, corner } = view;
    const scale = Math.min(view.box.width / page.width, view.box.height / page.height) * view.zoom;
    const within = (at: number, most: number) => Math.min(most - 1, Math.max(0, at));
    return { x: within((point.x - corner.x) / scale, page.width), y: within((point.y - corner.y) / scale, page.height) };
  };

  /** One message for each picture the screen could show, with all that was moved meanwhile. */
  let drawing = 0;
  let moved: Point | null = null;
  let wheel: (Point & { dx: number; dy: number }) | null = null;
  const flush = () => {
    cancelAnimationFrame(drawing);
    drawing = 0;
    const [place, turned] = [moved, wheel];
    moved = wheel = null;
    const point = parts.pointing();
    if (place && point) point(place, false, false);
    else if (place) say({ type: 'move', ...place });
    if (turned) say({ type: 'wheel', ...turned });
  };
  const soon = () => void (drawing ||= requestAnimationFrame(flush));

  // ---- The mouse. Fingers have events of their own below.

  let last = { at: 0, x: 0, y: 0, clicks: 0 };
  let isDown = false;
  box.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch') return;
    const view = parts.view();
    const at = inBox(event);
    const place = view && toPage(view, at);
    const button = buttons[event.button];
    event.preventDefault();
    if (!place || !button) return;
    flush();
    const point = parts.pointing();
    if (point) return point(place, true, false);
    focusAt(at);
    box.setPointerCapture(event.pointerId);
    const isAgain = event.timeStamp - last.at < quick && Math.hypot(at.x - last.x, at.y - last.y) < near;
    last = { at: event.timeStamp, ...at, clicks: isAgain ? (last.clicks % 3) + 1 : 1 };
    isDown = true;
    say({ type: 'press', ...place, down: true, button, clicks: last.clicks });
  }, active);
  box.addEventListener('pointermove', (event) => {
    const view = event.pointerType !== 'touch' && parts.view();
    if (!view) return;
    moved = isDown ? nearest(view, inBox(event)) : (toPage(view, inBox(event)) ?? moved);
    if (moved) soon();
  }, { signal });
  for (const name of ['pointerup', 'pointercancel'] as const) {
    box.addEventListener(name, (event) => {
      const view = parts.view();
      if (event.pointerType === 'touch' || !isDown || !view) return;
      isDown = false;
      flush();
      say({ type: 'press', ...nearest(view, inBox(event)), down: false, button: buttons[event.button] ?? 'left', clicks: last.clicks });
    }, { signal });
  }
  box.addEventListener('contextmenu', (event) => event.preventDefault(), { signal });
  box.addEventListener('wheel', (event) => {
    const view = parts.view();
    if (!view) return;
    event.preventDefault();
    // Two fingers on a touchpad that move apart arrive as a wheel with Ctrl.
    if (event.ctrlKey) return parts.setView(zoomed(view, Math.exp(-event.deltaY / 100), inBox(event)));
    const place = toPage(view, inBox(event));
    if (!place) return;
    const by = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? view.page.height : 1;
    wheel = { ...place, dx: (wheel?.dx ?? 0) + event.deltaX * by, dy: (wheel?.dy ?? 0) + event.deltaY * by };
    soon();
  }, active);

  // ---- Fingers

  let touching: Touching = untouched;
  let speed = { x: 0, y: 0, at: 0 };
  let gliding = 0;
  /** A page that is scrolled with a finger goes on for a while, as on every phone. */
  function glide(from: Point): void {
    let before = performance.now();
    const step = (now: number) => {
      const passed = now - before;
      before = now;
      const left = slows ** passed;
      speed = { ...speed, x: speed.x * left, y: speed.y * left };
      if (Math.hypot(speed.x, speed.y) < 0.03) return;
      say({ type: 'wheel', ...from, dx: speed.x * passed, dy: speed.y * passed });
      gliding = requestAnimationFrame(step);
    };
    gliding = requestAnimationFrame(step);
  }
  const byFingers = (event: TouchEvent) => {
    const view = parts.view();
    if (!view) return;
    event.preventDefault();
    cancelAnimationFrame(gliding);
    const fingers = [...event.targetTouches].map((one) => ({ id: one.identifier, ...inBox(one) }));
    const point = parts.pointing();
    if (point && fingers.length < 2 && touching.kind !== 'two' && touching.kind !== 'over') {
      const place = toPage(view, fingers[0] ?? inBox(event.changedTouches[0]!));
      touching = fingers[0] ? { kind: 'one', from: fingers[0], last: fingers[0], moves: false } : untouched;
      if (place) point(place, !fingers[0], true);
      return;
    }
    const was = touching;
    const { now, view: next, done } = touch(was, view, fingers, event.type === 'touchcancel');
    touching = now;
    if (next !== view) parts.setView(next);
    for (const one of done) {
      if (one.type === 'wheel') {
        const passed = Math.max(1, event.timeStamp - speed.at);
        speed = { x: one.dx / passed, y: one.dy / passed, at: event.timeStamp };
        say(one);
      } else say({ ...one, button: 'left', clicks: 1 });
    }
    // A finger that stood still before it was lifted meant to stop here.
    if (event.type === 'touchend' && was.kind === 'one' && was.moves && event.timeStamp - speed.at < 60) {
      const place = toPage(view, was.from);
      if (place) glide(place);
    }
    if (event.type === 'touchstart') speed = { x: 0, y: 0, at: event.timeStamp };
  };
  for (const name of ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const) box.addEventListener(name, byFingers, active);

  // ---- Keys and input methods

  /** The list of an input method opens where one writes, and that is about where one pressed. */
  function focusAt({ x, y }: Point): void {
    field.style.translate = `${Math.round(x)}px ${Math.round(y)}px`;
    field.focus({ preventScroll: true });
  }
  const held = new Set<string>();
  const press = (key: string) => {
    for (const down of [true, false]) say({ type: 'key', key, down });
  };
  /** One letter always stands in it: a phone tells of a Backspace only where there is something to take away. */
  const clear = () => {
    field.value = ' ';
    field.setSelectionRange(1, 1);
  };
  clear();

  field.addEventListener('keydown', (event) => {
    // 229: an input method has it, and says itself what comes of it.
    if (event.isComposing || event.keyCode === 229 || event.key === 'Dead' || event.key === 'Unidentified') return;
    const { key } = event;
    // While nothing goes into the page, these two lead on through the app as anywhere else.
    if ((key === 'Tab' || key === 'Escape') && !parts.mayTouch()) return;
    const withCommand = isMac ? event.metaKey : event.ctrlKey && !event.altKey;
    if (withCommand && key.toLowerCase() === 'l') {
      event.preventDefault();
      event.stopPropagation();
      return parts.toAddress();
    }
    if (withCommand) {
      if (!commands.test(key)) return;
      event.preventDefault();
      event.stopPropagation();
      say({ type: 'key', key: 'ControlOrMeta', down: true });
      press(key.length === 1 ? key.toLowerCase() : key);
      say({ type: 'key', key: 'ControlOrMeta', down: false });
      return;
    }
    if (key === 'Meta' || (key === 'Control' && !isMac)) return;
    event.preventDefault();
    // No key of the app is meant while one writes into the page.
    event.stopPropagation();
    // Some programs for Vietnamese write a whole syllable as one key.
    if ([...key].length > 1 && !/^[A-Z][A-Za-z\d]*$/.test(key)) return say({ type: 'text', text: key });
    if (modifiers.has(key)) held.add(key);
    say({ type: 'key', key, down: true });
  }, { signal });
  field.addEventListener('keyup', (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    held.delete(event.key);
    if (event.key !== 'Meta') say({ type: 'key', key: event.key, down: false });
  }, { signal });
  field.addEventListener('blur', () => {
    for (const key of held) say({ type: 'key', key, down: false });
    held.clear();
  }, { signal });

  let composing = false;
  field.addEventListener('compositionstart', () => (composing = true), { signal });
  field.addEventListener('compositionupdate', ({ data }) => say({ type: 'compose', text: data }), { signal });
  field.addEventListener('compositionend', ({ data }) => {
    composing = false;
    say(data ? { type: 'text', text: data } : { type: 'compose', text: '' });
    // Safari still writes the word after this.
    setTimeout(() => !composing && clear());
  }, { signal });
  // Keyboards of phones, and programs that write in place of the keys, tell of no key.
  field.addEventListener('beforeinput', (event) => {
    if (composing || event.isComposing || event.inputType === 'insertCompositionText' || event.inputType === 'insertFromComposition') return;
    event.preventDefault();
    if (event.inputType.startsWith('delete')) press('Backspace');
    else if (event.inputType === 'insertLineBreak' || event.inputType === 'insertParagraph') press('Enter');
    else if (event.data && event.inputType !== 'insertFromPaste') say({ type: 'text', text: event.data });
  }, { signal });
  field.addEventListener('paste', (event) => {
    event.preventDefault();
    const text = event.clipboardData?.getData('text/plain');
    if (text) say({ type: 'paste', text });
  }, { signal });

  return () => {
    over.abort();
    cancelAnimationFrame(drawing);
    cancelAnimationFrame(gliding);
  };
}
