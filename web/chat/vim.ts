/** The keys of vim that fingers know, for the message box: what one key does to the text, without a page. */

export interface Vim {
  isNormal: boolean;
  /** Keys that wait for more: `2d` until the `w` comes. */
  typed: string;
  /** What was cut or copied last. Whole lines end with a line break. */
  held: string;
}
export interface Made {
  vim: Vim;
  /** Put in the place of what stands from here to there. */
  edit?: { from: number; to: number; words: string };
  caret?: number;
  undo?: 'undo' | 'redo';
}

const startOf = (text: string, at: number) => text.lastIndexOf('\n', at - 1) + 1;
const endOf = (text: string, at: number) => (text.slice(at).includes('\n') ? text.indexOf('\n', at) : text.length);
const firstWordOf = (text: string, at: number) => startOf(text, at) + /^[^\S\n]*/.exec(text.slice(startOf(text, at)))![0].length;
const kindOf = (letter = ' ') => (/\s/.test(letter) ? 0 : /[\p{L}\p{M}\p{N}_]/u.test(letter) ? 1 : 2);

/** In normal mode the caret stands on a letter, not behind the last one. */
const onLetter = (text: string, at: number) => Math.max(startOf(text, at), Math.min(at, endOf(text, at) - 1));

function step(text: string, at: number, key: string): number {
  const goes = (from: number, by: 1 | -1, kind: number) => {
    let to = from;
    while (to >= 0 && to < text.length && kindOf(text[to]) === kind) to += by;
    return to;
  };
  const [start, end] = [startOf(text, at), endOf(text, at)];
  if (key === 'h') return Math.max(start, at - 1);
  if (key === 'l') return Math.min(end, at + 1);
  if (key === 'w') return goes(kindOf(text[at]) === 0 ? at : goes(at, 1, kindOf(text[at])), 1, 0);
  if (key === 'e') {
    const next = goes(at + 1, 1, 0);
    return Math.min(text.length, goes(next, 1, kindOf(text[next])) - 1);
  }
  if (key === 'b') {
    const last = goes(at - 1, -1, 0);
    return last < 0 ? 0 : goes(last, -1, kindOf(text[last])) + 1;
  }
  const column = at - start;
  if (key === 'j') return end === text.length ? at : Math.min(end + 1 + column, endOf(text, end + 1));
  if (key === 'k') return start === 0 ? at : Math.min(startOf(text, start - 1) + column, start - 1);
  return at;
}

/** Where the keys lead, and whether an order takes whole lines or the letter there too. Null: they lead nowhere. */
function reach(text: string, at: number, keys: string, count: number): { from: number; to: number; isLines?: true; withLast?: true } | null {
  if (/^[hlwebjk]$/.test(keys)) {
    let to = at;
    for (let times = 0; times < count; times++) to = step(text, to, keys);
    return { from: at, to, ...('jk'.includes(keys) && { isLines: true }), ...(keys === 'e' && { withLast: true }) };
  }
  if (keys === '0') return { from: at, to: startOf(text, at) };
  if (keys === '^') return { from: at, to: firstWordOf(text, at) };
  if (keys === '$') return { from: at, to: endOf(text, at) };
  if (keys === 'gg') return { from: at, to: 0, isLines: true };
  if (keys === 'G') return { from: at, to: text.length, isLines: true };
  if (/^[ia]w$/.test(keys)) {
    const kind = kindOf(text[at]);
    let [from, to] = [at, at];
    while (from > 0 && kindOf(text[from - 1]) === kind && text[from - 1] !== '\n') from--;
    while (to < text.length && kindOf(text[to]) === kind && text[to] !== '\n') to++;
    if (keys === 'aw') while (/[^\S\n]/.test(text[to] ?? '')) to++;
    return { from, to };
  }
  if (/^[ft].$/su.test(keys)) {
    let to = at;
    // Too few of them: it leads nowhere, and does not begin anew at the top.
    for (let times = 0; times < count && to >= 0; times++) to = text.indexOf(keys.slice(1), to + 1);
    if (to < 0 || to > endOf(text, at)) return null;
    return { from: at, to: keys[0] === 't' ? to - 1 : to, withLast: true };
  }
  return null;
}

const shortFor: Record<string, string> = { x: 'dl', X: 'dh', D: 'd$', C: 'c$', s: 'cl', S: 'cc', Y: 'yy' };

/** One key in normal mode. `redo` stands for Ctrl and R. */
export function press(vim: Vim, text: string, caret: number, key: string): Made {
  const typed = vim.typed + key;
  const [, first, order, second, given = ''] = /^([1-9]\d*)?(?:([dcy])([1-9]\d*)?)?(.*)$/su.exec(typed)!;
  const count = Math.min(999, Number(first ?? 1) * Number(second ?? 1));
  // Half an order: a count, a "d", a "g", and what is looked for by "f".
  if (given === '' || (order ? /^[gftia]$/ : /^[gftr]$/).test(given)) return { vim: { ...vim, typed } };
  const rest: Vim = { ...vim, typed: '' };
  const writes = (caretAt: number, edit?: Made['edit']): Made => ({ vim: { ...rest, isNormal: false }, caret: caretAt, ...(edit && { edit }) });
  if (!order && shortFor[given]) return press({ ...rest, typed: `${first ?? ''}${shortFor[given]!.slice(0, -1)}` }, text, caret, shortFor[given]!.slice(-1));

  const [start, end] = [startOf(text, caret), endOf(text, caret)];
  if (!order) {
    if (given === 'u' || given === 'redo') return { vim: rest, undo: given === 'u' ? 'undo' : 'redo' };
    if (given === 'i') return writes(caret);
    if (given === 'a') return writes(Math.min(caret + 1, end));
    if (given === 'I') return writes(firstWordOf(text, caret));
    if (given === 'A') return writes(end);
    if (given === 'o') return writes(end + 1, { from: end, to: end, words: '\n' });
    if (given === 'O') return writes(start, { from: start, to: start, words: '\n' });
    if (given[0] === 'r') return caret + count > end ? { vim: rest } : { vim: rest, edit: { from: caret, to: caret + count, words: given.slice(1).repeat(count) }, caret: caret + count - 1 };
    if (/^p$/i.test(given)) {
      if (!vim.held) return { vim: rest };
      const isLines = vim.held.endsWith('\n');
      const words = vim.held.repeat(count);
      const at = isLines ? (given === 'P' ? start : Math.min(end + 1, text.length)) : given === 'P' ? caret : Math.min(caret + 1, end);
      // Behind the last line there is no line break yet.
      const isAfterLast = isLines && given === 'p' && end === text.length;
      return { vim: rest, edit: { from: at, to: at, words: isAfterLast ? `\n${words.slice(0, -1)}` : words }, caret: isLines ? at + (isAfterLast ? 1 : 0) : at + words.length - 1 };
    }
    const led = reach(text, caret, given, count);
    return led ? { vim: rest, caret: onLetter(text, led.to) } : { vim: rest };
  }

  let [from, to, isLines] = [caret, caret, false];
  if (given === order) {
    isLines = true;
    for (let times = 1; times < count; times++) to = step(text, to, 'j');
  } else {
    // As vim itself has it: a word that is changed keeps the space behind it.
    const led = reach(text, caret, order === 'c' && given === 'w' && kindOf(text[caret]) > 0 ? 'e' : given, count);
    if (!led) return { vim: rest };
    [from, to] = [Math.min(led.from, led.to), Math.max(led.from, led.to) + (led.withLast ? 1 : 0)];
    isLines = Boolean(led.isLines);
    if (given === 'w') to = Math.min(to, Math.max(caret, count > 1 ? to : endOf(text, caret)));
  }
  if (isLines) [from, to] = [startOf(text, from), endOf(text, to)];
  const held = text.slice(from, to) + (isLines ? '\n' : '');
  if (order === 'y') return { vim: { ...rest, held }, caret: isLines ? caret : from };
  if (order === 'c') return { vim: { isNormal: false, typed: '', held }, edit: { from, to, words: '' }, caret: from };
  // A line goes with its line break; the last one with the one before it.
  if (isLines && to < text.length) to++;
  else if (isLines && from > 0) from--;
  const left = text.slice(0, from) + text.slice(to);
  return { vim: { ...rest, held }, edit: { from, to, words: '' }, caret: isLines ? firstWordOf(left, Math.min(from + (to > text.length - 1 && from > 0 ? 1 : 0), left.length)) : onLetter(left, from) };
}
