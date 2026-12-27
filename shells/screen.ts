// What a window needs to show a shell again: the last bytes that were printed, and the modes that were set before them.
//
// There is no emulator here, which would hold the screen as rows of letters. It would add: the exact screen of a full-screen program without
// asking it to draw anew, a past counted in lines instead of bytes and broken anew for another width, colours that began before the cut, and
// answers to what programs ask a terminal while no window is open. It would cost several times the memory and the time per byte.

import { newId } from '../protocol/ids.ts';

const esc = 0x1b;
const bell = 0x07;
/** Modes of which only one can be on; the last one set counts. */
const groups: Record<string, string> = {
  9: 'mouse', 1000: 'mouse', 1002: 'mouse', 1003: 'mouse',
  1005: 'mouse-form', 1006: 'mouse-form', 1015: 'mouse-form', 1016: 'mouse-form',
  47: 'second-screen', 1047: 'second-screen', 1049: 'second-screen',
};
const offAtFirst = new Set(['1', '45', '66', '1004', '2004', ...Object.keys(groups)]);
const onAtFirst = new Set(['7', '25']);
/** What a soft reset (`CSI ! p`) puts back. */
const soft = ['1', '7', '25', 'insert', 'keypad'];
const longestTitle = 200;

/** Reads what a program prints just far enough to know its modes, its title, and where it may be cut. */
export class Follower {
  title = '';
  #state: 'text' | 'esc' | 'esc-more' | 'csi' | 'string' | 'string-esc' = 'text';
  /** Bytes the letter that was begun still lacks. */
  #lacks = 0;
  #held: number[] = [];
  #isOsc = false;
  #modes = new Map<string, string>();

  /** Neither a letter nor a sequence is open. */
  get rests(): boolean {
    return this.#state === 'text' && this.#lacks === 0;
  }
  /** What brings a fresh screen into the modes of this one. */
  get modes(): string {
    return [...this.#modes.values()].join('');
  }
  get secondScreen(): boolean {
    return this.#modes.has('second-screen');
  }

  feed(bytes: Uint8Array): this {
    for (let index = 0; index < bytes.length; index++) this.#take(bytes[index]!);
    return this;
  }

  #take(byte: number): void {
    if (this.#state === 'text') {
      if (byte === esc) this.#begin('esc');
      else if (byte < 0x80) this.#lacks = 0;
      else if (byte < 0xc0) this.#lacks = Math.max(0, this.#lacks - 1);
      else this.#lacks = byte < 0xe0 ? 1 : byte < 0xf0 ? 2 : 3;
      return;
    }
    // CAN and SUB break off whatever was begun.
    if (byte === 0x18 || byte === 0x1a) return void (this.#state = 'text');
    if (this.#state === 'string') {
      if (byte === esc) this.#state = 'string-esc';
      else if (byte === bell && this.#isOsc) this.#endString();
      // Four bytes for each sign, and the number and semicolon in front.
      else if (this.#isOsc && this.#held.length < longestTitle * 4 + 2) this.#held.push(byte);
      return;
    }
    if (this.#state === 'string-esc') {
      this.#endString();
      if (byte === 0x5c) return;
      this.#begin('esc');
    }
    if (byte === esc) return this.#begin('esc');
    if (this.#state === 'csi') {
      if (byte >= 0x40 && byte <= 0x7e) this.#endCsi(String.fromCharCode(byte));
      else if (byte >= 0x20 && this.#held.length < 100) this.#held.push(byte);
      return;
    }
    const sign = String.fromCharCode(byte);
    if (this.#state === 'esc') {
      if (sign === '[') return this.#begin('csi');
      if (']PX^_'.includes(sign)) {
        this.#isOsc = sign === ']';
        return this.#begin('string');
      }
      if (sign === 'c') this.#modes.clear();
      if (sign === '=') this.#set('keypad', '\x1b=');
      if (sign === '>') this.#modes.delete('keypad');
    }
    if (byte >= 0x20) this.#state = byte < 0x30 ? 'esc-more' : 'text';
  }

  #begin(state: 'esc' | 'csi' | 'string'): void {
    this.#state = state;
    this.#lacks = 0;
    this.#held = [];
  }

  #endString(): void {
    this.#state = 'text';
    const text = this.#isOsc ? Buffer.from(this.#held).toString() : '';
    if (!/^[02];/.test(text)) return;
    // It stands in lists: no line ends, and nothing that turns the direction of writing round.
    this.title = [...text.slice(2).replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' ')].slice(0, longestTitle).join('').trim();
  }

  #endCsi(end: string): void {
    this.#state = 'text';
    const held = String.fromCharCode(...this.#held);
    if (end === 'q' && held.endsWith(' ')) return this.#set('cursor-shape', `\x1b[${held}q`);
    if (end === 'p' && held === '!') return soft.forEach((name) => this.#modes.delete(name));
    if (end !== 'h' && end !== 'l') return;
    if (held === '4') return end === 'h' ? this.#set('insert', '\x1b[4h') : void this.#modes.delete('insert');
    if (!held.startsWith('?')) return;
    for (const mode of held.slice(1).split(';')) {
      if (!offAtFirst.has(mode) && !onAtFirst.has(mode)) continue;
      const name = groups[mode] ?? mode;
      if ((end === 'h') === onAtFirst.has(mode)) this.#modes.delete(name);
      else this.#set(name, `\x1b[?${mode}${end}`);
    }
  }

  /** At the end of the row, because some modes depend on which came last. */
  #set(name: string, sequence: string): void {
    this.#modes.delete(name);
    this.#modes.set(name, sequence);
  }
}

/** How far to look for the end of a line when the past is cut. */
const lineWithin = 4096;

/** The last `most` bytes a shell printed. Places are counted from its first byte. */
export class Past {
  /** Places of one run say nothing about another. */
  readonly run = newId();
  start = 0;
  end = 0;
  /** Stands at the end. */
  readonly follower = new Follower();
  /** Stands at the start, and so knows the modes that what fell out has left. */
  #behind = new Follower();
  #room = Buffer.allocUnsafe(16 * 1024);
  /** Where `start` lies in the room. */
  #from = 0;
  readonly #most: number;

  constructor(most: number) {
    this.#most = most;
  }

  get modesAtStart(): string {
    return this.#behind.modes;
  }

  add(bytes: Uint8Array): void {
    this.follower.feed(bytes);
    this.#makeRoom(bytes.length);
    this.#room.set(bytes, this.#from + this.end - this.start);
    this.end += bytes.length;
    if (this.end - this.start > this.#most) this.#cut(this.end - this.start - this.#most);
  }

  /** A copy, because the room is written over. */
  since(at: number): Buffer {
    return Buffer.from(this.#room.subarray(this.#from + at - this.start, this.#from + this.end - this.start));
  }

  #makeRoom(more: number): void {
    const has = this.end - this.start;
    if (this.#from + has + more <= this.#room.length) return;
    const kept = this.#room.subarray(this.#from, this.#from + has);
    // A quarter more than is kept, so that not every piece moves everything.
    const wanted = Math.max(has + more, Math.min(this.#room.length * 2, Math.ceil(this.#most * 1.25)));
    if (wanted > this.#room.length) this.#room = Buffer.concat([kept], wanted);
    else this.#room.copyWithin(0, this.#from, this.#from + has);
    this.#from = 0;
  }

  /** Lets at least `count` bytes go, up to the end of a line if one is near, and never in the middle of a letter or a sequence. */
  #cut(count: number): void {
    const has = this.#room.subarray(this.#from, this.#from + this.end - this.start);
    const lineEnd = has.subarray(count, count + lineWithin).indexOf('\n');
    let goes = lineEnd < 0 ? count : count + lineEnd + 1;
    this.#behind.feed(has.subarray(0, goes));
    while (!this.#behind.rests && goes < has.length) this.#behind.feed(has.subarray(goes, ++goes));
    this.#from += goes;
    this.start += goes;
  }
}
