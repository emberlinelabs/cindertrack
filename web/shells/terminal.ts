// One window on one shell: xterm.js on the line, without any look of its own. Colours, letters and all questions to the person come from outside.

import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal, type ITerminalOptions, type ITheme } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import type { ShellTell } from '../../protocol/shells.ts';
import { hexOf } from '../parts/colours.ts';
import { addressesIn, findIn, lineAround, pathsIn, spotOf, type Rows, type Spot } from './buffer.ts';
import { afterKey, keySends, pasteOf, tapped, type DownFor, type Key } from './keys.ts';
import { linkTo, type LinkState } from './link.ts';
import { hearTouch } from './touch.ts';

export interface Look {
  theme: ITheme;
  fontFamily: string;
  fontSize: number;
  /** The ground of what was found. */
  found: string;
}

/** At 7 the narrowest phone, 375 px, shows the 80 columns programs are drawn for; at 32 it shows 17, and a prompt has no room any more. */
const [smallest, largest] = [7, 32];

/** The names of the palette as colours a terminal can draw with, as they are on this element now. */
export function lookAt(element: HTMLElement, fontSize: number): Look {
  const colours = hexOf(['ink', 'soft', 'faint', 'terminal', 'minus', 'plus', 'code-type', 'code-num', 'code-key', 'code-cyan', 'cord', 'edge', 'line-strong'], element);
  const { ink, soft, faint, terminal: back, minus: red, plus: green, 'code-type': yellow, 'code-num': blue, 'code-key': magenta, 'code-cyan': cyan } = colours;
  const theme: ITheme = {
    background: back, foreground: soft, cursor: ink, cursorAccent: back, selectionBackground: colours.cord, selectionForeground: ink,
    black: colours.edge, red, green, yellow, blue, magenta, cyan, white: soft,
    brightBlack: faint, brightRed: red, brightGreen: green, brightYellow: yellow, brightBlue: blue, brightMagenta: magenta, brightCyan: cyan, brightWhite: ink,
  };
  const look = { theme, fontFamily: getComputedStyle(element).fontFamily, fontSize, found: colours['line-strong'] };
  return look;
}
export type HoldName = 'ctrl' | 'alt' | 'shift';
export type Holds = Record<HoldName, DownFor>;
export const noHolds: Holds = { ctrl: 'none', alt: 'none', shift: 'none' };

export interface TerminalParts {
  place: HTMLElement;
  id: string;
  look: Look;
  state(state: LinkState): void;
  /** `size` (with `leads`: when it is false, the window shows the size of another one), `title`, `state` and `bye`. */
  hear(tell: ShellTell): void;
  holds(holds: Holds): void;
  /** Whether this paste may go to the program: it would run line by line, is long, or holds characters nobody sees. */
  askPaste(text: string, why: 'lines' | 'long' | 'hidden'): Promise<boolean>;
  /** `atOnce`: pressed with Cmd or Ctrl. Otherwise ask what to do with it, at this place of the window. */
  openLink(url: string, atOnce: boolean, x: number, y: number): void;
  /** Whether a text such as `src/a.ts:12` names a file; only then it can be pressed. */
  isFile(path: string): Promise<boolean>;
  openPath(path: string): void;
  /** A program puts something into the person's clipboard. */
  copy(text: string): void;
  /** Something is selected, and ends at this place of the window; null: nothing is, or it is out of sight. */
  selected(at: { x: number; y: number } | null): void;
  /** Two fingers made the letters larger or smaller. */
  sized(fontSize: number): void;
}

const still = 50;
const linesKept = 5_000;
/** What is drawn is told at least this often. */
const tellEvery = 32 * 1024;
const isMac = /Mac|iPhone|iPad/.test(navigator.userAgent);

export function openTerminal(parts: TerminalParts) {
  const { place, id } = parts;
  const { found: firstFound, ...first } = parts.look;
  let foundColour = firstFound;
  const options: ITerminalOptions = {
    ...first,
    lineHeight: 1.2,
    // For the marks on what was found.
    allowProposedApi: true,
    scrollback: linesKept,
    // Also for programs that choose colours without knowing the surface.
    minimumContrastRatio: 4.5,
    linkHandler: { activate: (event, url) => follow(event, url) },
  };
  const term = new Terminal(options);
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new WebLinksAddon(follow));
  term.open(place);
  drawFast(term);

  let holds = noHolds;
  let leads = false;
  /** Printed before this window came, up to `past`; drawn up to `drawn`. */
  let past = 0;
  let drawn = 0;
  let told = 0;
  let got = 0;

  const link = linkTo(id, {
    state: parts.state,
    print(bytes, at) {
      got = at;
      term.write(bytes, () => {
        drawn = at;
        if (at < got && at - told < tellEvery) return;
        told = at;
        link.say({ type: 'read', at });
      });
    },
    hear(tell) {
      if (tell.type === 'joined') {
        past = tell.now;
        if (tell.reset) {
          got = told = tell.at;
          // Through the same row as what was printed before: that may still be waiting to be drawn.
          term.write(`\x1bc${tell.modes}`, () => (drawn = tell.at));
        }
        // After joining, because the program may still draw for the old size.
        queueMicrotask(offerSize);
        return;
      }
      if (tell.type === 'size') {
        leads = tell.leads;
        term.write('', () => fitTo(tell.cols, tell.rows));
      }
      parts.hear(tell);
    },
  });

  /** Another height leaves every line where it is, but xterm.js forgets what was selected. */
  function fitTo(cols: number, height: number): void {
    const before = cols === term.cols ? term.getSelectionPosition() : undefined;
    const fingers = picked;
    term.resize(cols, height);
    if (!before || term.hasSelection()) return;
    const [from, to] = [before.start, before.end].map(({ x, y }) => y * cols + x) as [number, number];
    if (fingers) return pick(from, to);
    term.select(before.start.x, before.start.y, to - from);
    // It is the same as the last one xterm.js told of, so of this one it says nothing.
    if (!isPressed) showSelected();
  }

  function offerSize(): void {
    const size = fit.proposeDimensions();
    if (size && size.cols > 1 && size.rows > 1) link.say({ type: 'size', cols: Math.min(size.cols, 1000), rows: Math.min(size.rows, 1000) });
  }

  // What programs ask a terminal is answered by one window only, and never for what is drawn again: the answer would be typed into whatever
  // runs now.
  const isQuiet = () => !leads || drawn < past;
  for (const form of [
    { final: 'c' }, { prefix: '>', final: 'c' }, { prefix: '=', final: 'c' }, { final: 'n' }, { prefix: '?', final: 'n' },
    { intermediates: '$', final: 'p' }, { prefix: '?', intermediates: '$', final: 'p' }, { prefix: '>', final: 'q' },
  ])
    term.parser.registerCsiHandler(form, isQuiet);
  term.parser.registerDcsHandler({ intermediates: '$', final: 'q' }, isQuiet);
  for (const number of [4, 10, 11, 12]) term.parser.registerOscHandler(number, (data) => data.includes('?') && isQuiet());
  term.parser.registerOscHandler(52, (data) => {
    const text = isQuiet() ? null : copied(data);
    if (text) parts.copy(text);
    return true;
  });

  function follow(event: MouseEvent, url: string): void {
    parts.openLink(url, event.metaKey || event.ctrlKey, event.clientX, event.clientY);
  }

  function rows(): Rows {
    const { active } = term.buffer;
    const cell = active.getNullCell();
    return {
      cols: term.cols,
      count: active.length,
      row(n) {
        const line = active.getLine(n);
        if (!line) return;
        const letters = Array.from({ length: term.cols }, (_, col) => (line.getCell(col, cell)?.getWidth() === 0 ? '' : cell.getChars() || ' '));
        return { isWrapped: line.isWrapped, letters };
      },
    };
  }

  const known = new Map<string, Promise<boolean>>();
  function isFile(path: string): Promise<boolean> {
    // One that is not there yet may be in a moment.
    const asked = known.get(path) ?? parts.isFile(path).catch(() => false).then((is) => is || (known.delete(path), false));
    known.set(path, asked);
    return asked;
  }
  term.registerLinkProvider({
    async provideLinks(number, give) {
      const all = rows();
      const line = lineAround(all, number - 1);
      const found = line ? pathsIn(line.text).slice(0, 20) : [];
      const links = await Promise.all(
        found.map(async ({ from, to }) => {
          const text = line!.text.slice(from, to);
          const { row, col, cells } = spotOf(line!, all.cols, from, to);
          const end = col + cells - 1;
          const isHere = row <= number - 1 && row + Math.floor(end / all.cols) >= number - 1;
          if (!isHere || !(await isFile(text))) return [];
          return [{ text, range: { start: { x: col + 1, y: row + 1 }, end: { x: (end % all.cols) + 1, y: row + 1 + Math.floor(end / all.cols) } }, activate: () => parts.openPath(text) }];
        }),
      );
      give(links.flat());
    },
  });

  // Where something is, in the window and in what was printed.
  const boxOf = () => {
    const { left, top, width, height } = (place.querySelector('.xterm-screen') ?? place).getBoundingClientRect();
    return { left, top, cellWidth: width / term.cols, cellHeight: height / term.rows };
  };
  function cellAt(x: number, y: number): { row: number; col: number } {
    const { left, top, cellWidth, cellHeight } = boxOf();
    const within = (value: number, most: number) => Math.max(0, Math.min(Math.floor(value), most - 1));
    return { row: term.buffer.active.viewportY + within((y - top) / cellHeight, term.rows), col: within((x - left) / cellWidth, term.cols) };
  }

  // What a finger has selected, as cells counted from the top of what was printed. `held` is the end that stays.
  let picked: { from: number; to: number } | null = null;
  let held: { from: number; to: number } | null = null;
  const handles = (['from', 'to'] as const).map((end) => {
    const handle = document.createElement('i');
    handle.className = 'terminal-handle';
    handle.dataset.end = end;
    handle.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
      handle.setPointerCapture(event.pointerId);
      const cell = picked && (end === 'from' ? picked.to - 1 : picked.from);
      held = cell === null ? null : { from: cell, to: cell + 1 };
    });
    // Above the finger, where one can see it.
    handle.addEventListener('pointermove', (event) => handle.hasPointerCapture(event.pointerId) && extend(event.clientX, event.clientY - 24));
    handle.addEventListener('touchend', (event) => event.preventDefault());
    return handle;
  });
  function pick(from: number, to: number): void {
    // A new selection takes the old one away first, which would take the handles with it.
    picked = null;
    term.select(from % term.cols, Math.floor(from / term.cols), to - from);
    picked = { from, to };
    showSelected();
  }
  function hold(x: number, y: number): void {
    const { row, col } = cellAt(x, y);
    const line = lineAround(rows(), row);
    const cell = row * term.cols + col;
    const at = line?.cells.findLastIndex((one) => line.first * term.cols + one <= cell) ?? -1;
    const word = at < 0 ? undefined : [...line!.text.matchAll(/[^\s"'`()<>|]+/g)].find(({ index, 0: text }) => index <= at && at < index + text.length);
    const spot = word ? spotOf(line!, term.cols, word.index, word.index + word[0].length) : { row, col, cells: 1 };
    const from = spot.row * term.cols + spot.col;
    held = { from, to: from + spot.cells };
    pick(held.from, held.to);
    navigator.vibrate?.(10);
  }
  function extend(x: number, y: number): void {
    if (!held) return;
    const { row, col } = cellAt(x, y);
    const cell = row * term.cols + col;
    pick(Math.min(held.from, cell), Math.max(held.to, cell + 1));
  }
  function showSelected(): void {
    const range = term.hasSelection() && !isMarking ? term.getSelectionPosition() : undefined;
    if (!range) picked = null;
    const { left, top, cellWidth, cellHeight } = boxOf();
    const placed = place.getBoundingClientRect();
    const { viewportY } = term.buffer.active;
    const isSeen = (row: number) => row >= viewportY && row < viewportY + term.rows;
    for (const [n, cell] of [picked?.from ?? 0, picked?.to ?? 0].entries()) {
      const row = Math.floor((n === 1 ? cell - 1 : cell) / term.cols);
      const col = n === 1 ? ((cell - 1) % term.cols) + 1 : cell % term.cols;
      const handle = handles[n]!;
      handle.hidden = !picked || !isSeen(row);
      handle.style.translate = `${left - placed.left + col * cellWidth}px ${top - placed.top + (row - viewportY + 1) * cellHeight}px`;
    }
    const end = range?.end;
    parts.selected(end && isSeen(end.y) ? { x: left + end.x * cellWidth, y: top + (end.y - viewportY + 1) * cellHeight } : null);
  }
  let isPressed = false;
  term.onSelectionChange(() => {
    if (!isPressed && !picked) showSelected();
  });
  let shownFrom = 0;
  term.onRender(() => {
    if (term.buffer.active.viewportY === shownFrom) return;
    shownFrom = term.buffer.active.viewportY;
    if (term.hasSelection() && !isPressed) showSelected();
  });

  /** One step of a wheel for each line: a program that reads the mouse or has the whole screen gets it as it wants it. */
  function scroll(lines: number): void {
    if (term.buffer.active.type === 'normal' && term.modes.mouseTrackingMode === 'none') return term.scrollLines(lines);
    const { left, top } = boxOf();
    const target = place.querySelector('.xterm-screen')!;
    for (let n = Math.min(Math.abs(lines), term.rows); n > 0; n--)
      target.dispatchEvent(new WheelEvent('wheel', { deltaY: Math.sign(lines), deltaMode: WheelEvent.DOM_DELTA_LINE, clientX: left + 1, clientY: top + 1, bubbles: true, cancelable: true }));
  }
  function tap(x: number, y: number): boolean {
    if (!leads) link.say({ type: 'use' });
    if (term.hasSelection()) {
      term.clearSelection();
      return true;
    }
    const { row, col } = cellAt(x, y);
    const all = rows();
    const line = lineAround(all, row);
    if (!line) return false;
    const isAt = ({ from, to }: { from: number; to: number }) => {
      const spot = spotOf(line, all.cols, from, to);
      const cell = (row - spot.row) * all.cols + col - spot.col;
      return cell >= 0 && cell < spot.cells;
    };
    const url = addressesIn(line.text).find(isAt);
    if (url) {
      parts.openLink(line.text.slice(url.from, url.to), false, x, y);
      return true;
    }
    const path = pathsIn(line.text).find(isAt);
    if (!path) return false;
    const text = line.text.slice(path.from, path.to);
    void isFile(text).then((is) => (is ? parts.openPath(text) : term.focus()));
    return true;
  }
  let sizeBefore = 0;
  const endTouch = hearTouch(place, {
    line: () => boxOf().cellHeight,
    scroll, tap, hold, extend,
    pinch(factor) {
      if (factor === 1) sizeBefore = term.options.fontSize!;
      const next = Math.round(Math.max(smallest, Math.min(largest, sizeBefore * factor)));
      if (next !== term.options.fontSize) parts.sized(next);
    },
  });

  // Marks for what was found. The one that is stood on is the selection, which has its own colour.
  let isMarking = false;
  let marks: { dispose(): void }[] = [];
  let found: Spot[] = [];
  let foundAt = -1;
  function unmark(): void {
    for (const mark of marks) mark.dispose();
    marks = [];
  }
  function mark({ row, col, cells }: Spot): void {
    const { baseY, cursorY } = term.buffer.active;
    for (let from = col, left = cells, at = row; left > 0; at++, from = 0) {
      const width = Math.min(left, term.cols - from);
      left -= width;
      const marker = term.registerMarker(at - baseY - cursorY);
      const drawn = marker && term.registerDecoration({ marker, x: from, width, backgroundColor: foundColour });
      if (marker) marks.push(marker);
      if (drawn) marks.push(drawn);
    }
  }
  function standOn(at: number): { at: number; count: number } {
    foundAt = at;
    const spot = found[at];
    isMarking = true;
    found.forEach((one, n) => n !== at && mark(one));
    if (spot) {
      term.select(spot.col, spot.row, spot.cells);
      const { viewportY } = term.buffer.active;
      if (spot.row < viewportY || spot.row >= viewportY + term.rows) term.scrollToLine(Math.max(0, spot.row - Math.floor(term.rows / 2)));
    } else term.clearSelection();
    return { at: spot ? at + 1 : 0, count: found.length };
  }
  function find(text: string, step = 0): { at: number; count: number } {
    const before = found[foundAt];
    unmark();
    found = findIn(rows(), text);
    if (found.length === 0) return standOn(-1);
    // From where one stands, or from what is on the screen; more may have been printed meanwhile.
    const from = before && step !== 0 ? before : { row: term.buffer.active.viewportY, col: 0 };
    const isBefore = (one: Spot) => one.row < from.row || (one.row === from.row && one.col < from.col);
    const passed = found.filter(isBefore).length;
    const isThere = found[passed]?.row === from.row && found[passed]?.col === from.col;
    const at = step === 0 ? Math.min(passed, found.length - 1) : step > 0 ? passed + (isThere ? 1 : 0) : passed - 1;
    return standOn((at + found.length) % found.length);
  }

  const heldNow = () => ({ ctrl: holds.ctrl !== 'none', alt: holds.alt !== 'none', shift: holds.shift !== 'none', meta: false });
  const modes = () => ({ cursorKeys: term.modes.applicationCursorKeysMode, isMac });
  function setHolds(next: Holds): void {
    holds = next;
    parts.holds(holds);
  }
  /** One letter of the phone's keyboard, with what is held in the row; a whole word or a report of the mouse stays as it is. */
  function withHolds(text: string): string {
    const { ctrl, alt, shift, meta } = heldNow();
    if ([...text].length !== 1 || !(ctrl || alt || shift)) return text;
    setHolds({ ctrl: afterKey(holds.ctrl), alt: afterKey(holds.alt), shift: afterKey(holds.shift) });
    const key = shift ? text.toUpperCase() : text;
    return keySends({ key, ctrl, alt, shift: false, meta }, modes()) ?? text;
  }

  term.onData((data) => link.type(withHolds(data)));
  // Reports of the mouse in the old form are bytes, not letters.
  term.onBinary((data) => link.type(Uint8Array.from(data, (sign) => sign.charCodeAt(0))));
  term.attachCustomKeyEventHandler((event) => {
    // Letters, and everything an input method is putting together, come as text.
    if (event.type !== 'keydown' || event.isComposing || event.keyCode === 229) return true;
    const { key, code, ctrlKey: ctrl, altKey: alt, shiftKey: shift, metaKey: meta } = event;
    if (!ctrl && !alt && [...key].length === 1) return true;
    const sends = keySends({ key, code, ctrl, alt, shift, meta, composes: event.getModifierState('AltGraph') || (isMac && alt && !ctrl) }, modes());
    if (sends === null) return true;
    event.preventDefault();
    term.input(sends);
    return false;
  });

  async function paste(text: string): Promise<void> {
    if (!text) return;
    const { ask } = pasteOf(text, { bracketed: term.modes.bracketedPasteMode });
    if (ask && !(await parts.askPaste(text, ask))) return;
    // The program may have changed its mind meanwhile.
    link.type(pasteOf(text, { bracketed: term.modes.bracketedPasteMode }).sends);
    term.scrollToBottom();
  }

  const over = new AbortController();
  const { signal } = over;
  place.addEventListener(
    'paste',
    (event) => {
      event.preventDefault();
      event.stopPropagation();
      void paste(event.clipboardData?.getData('text/plain') ?? '');
    },
    { capture: true, signal },
  );
  place.append(...handles);
  place.addEventListener(
    'pointerdown',
    ({ pointerType }) => {
      // A finger that only scrolls does not take the lead; its tap does.
      if (pointerType === 'touch') return;
      isPressed = true;
      picked = null;
      if (!leads) link.say({ type: 'use' });
    },
    { capture: true, signal },
  );
  window.addEventListener(
    'pointerup',
    () => {
      if (!isPressed) return;
      isPressed = false;
      // xterm.js hears the same release and ends its selection then.
      queueMicrotask(showSelected);
    },
    { signal },
  );
  // A letter that arrives late is wider or narrower than the one that was measured.
  document.fonts?.addEventListener('loadingdone', measureAgain, { signal });

  function measureAgain(): void {
    const { fontFamily } = term.options;
    term.options.fontFamily = 'monospace';
    term.options.fontFamily = fontFamily;
    offerSize();
  }

  let settling: ReturnType<typeof setTimeout> | undefined;
  const watcher = new ResizeObserver(() => {
    clearTimeout(settling);
    settling = setTimeout(offerSize, still);
  });
  watcher.observe(place);

  const opened = {
    /** A key of the row, named as `KeyboardEvent.key` names it, with what is held there. */
    press(key: string): void {
      const sends = keySends({ key, ...heldNow() }, modes());
      setHolds({ ctrl: afterKey(holds.ctrl), alt: afterKey(holds.alt), shift: afterKey(holds.shift) });
      if (sends === null) return;
      link.type(sends);
      term.scrollToBottom();
    },
    /** One key with its modifiers, whatever is held in the row. */
    send: (pressed: Partial<Key> & Pick<Key, 'key'>): void => link.type(keySends({ ctrl: false, alt: false, shift: false, meta: false, ...pressed }, modes()) ?? ''),
    tap: (name: HoldName): void => setHolds({ ...holds, [name]: tapped[holds[name]] }),
    paste,
    focus: (): void => term.focus(),
    /** Painted anew, not built anew: the line stays. */
    setLook({ found: next, ...look }: Look): void {
      foundColour = next;
      Object.assign(term.options, look);
      offerSize();
    },
    /** What stands on the screen or above it, all marked; `step` goes on to the next one or back. `at` counts from 1, 0: nothing found. */
    find,
    /** Where the hit one stands on is on the screen, for a test that points at it. */
    spot: () => found[foundAt] && { row: found[foundAt]!.row - term.buffer.active.viewportY, col: found[foundAt]!.col, rows: term.rows, cols: term.cols },
    endFind(): void {
      unmark();
      found = [];
      foundAt = -1;
      isMarking = false;
    },
    selection: (): string => term.getSelection(),
    unselect: (): void => term.clearSelection(),
    /** The last lines that were printed, as plain text; a line that was broken to fit is one again. */
    recentText(lines = 200): string {
      const { active } = term.buffer;
      // On the second screen a program may leave the cursor anywhere.
      const end = active.type === 'alternate' ? term.rows - 1 : active.baseY + active.cursorY;
      const read: string[] = [];
      for (let at = Math.max(0, end - lines + 1); at <= end; at++) {
        const line = active.getLine(at);
        const text = line?.translateToString(!active.getLine(at + 1)?.isWrapped) ?? '';
        if (line?.isWrapped && read.length > 0) read[read.length - 1] += text;
        else read.push(text);
      }
      return read.join('\n');
    },
    /** After a program that died: mouse, second screen and cursor as they were. What was printed stays. */
    mend: (): void => link.say({ type: 'mend' }),
    clear: (): void => link.say({ type: 'clear' }),
    /** From now on this window's size counts. */
    lead: (): void => link.say({ type: 'use' }),
    rest: (is: boolean): void => link.rest(is),
    /** Closes this window. The shell goes on. */
    close(): void {
      over.abort();
      clearTimeout(settling);
      watcher.disconnect();
      endTouch();
      for (const handle of handles) handle.remove();
      link.close();
      term.dispose();
    },
  };
  // For the console, and for the test that reads what stands on the screen.
  Object.assign(place, { terminal: opened });
  return opened;
}
export type OpenTerminal = ReturnType<typeof openTerminal>;

/** On the graphics card where there is one; otherwise, and when the browser takes it away, xterm.js draws by itself. */
function drawFast(term: Terminal): void {
  try {
    const webgl = new WebglAddon();
    webgl.onContextLoss(() => webgl.dispose());
    term.loadAddon(webgl);
  } catch {
    // No WebGL here.
  }
}

/** What `OSC 52` wants to copy; null when it asks to read the clipboard, which no program may, or is no text. */
function copied(data: string): string | null {
  const encoded = data.slice(data.indexOf(';') + 1);
  if (encoded === '?') return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(encoded), (sign) => sign.charCodeAt(0)));
  } catch {
    return null;
  }
}
