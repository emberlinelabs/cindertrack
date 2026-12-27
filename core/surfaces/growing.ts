import { isPlain } from './catalog.ts';
import { readPage, type Page } from './page.ts';
import { isFields, put, read, type Data } from './pointers.ts';
import { parts, wholePlace } from './read.ts';
import { asSet } from './saved.ts';

/** What can be shown of a `surface_put` that is still being written: pieces that are whole, where they will stand in the end. */
interface SoFar {
  title: string;
  data: Data;
  drawing: unknown;
  /** More of the drawing is to come. */
  hasRest: boolean;
  /** Null for a drawing. */
  page: Page | null;
  /** Of the page nothing is to be seen yet. */
  isEmpty: boolean;
}

/** `input`: as `closeTail` gives it, so of each object and list only the last entry may be unfinished. Undefined: there is nothing to show. */
export function soFar(input: unknown): SoFar | undefined {
  // One that stands there is read and pressed until the whole of its change has come.
  if (!isFields(input) || input.surface !== undefined || !['data', 'drawing', 'page'].some((name) => Object.hasOwn(input, name))) return undefined;
  const isOpen = (name: string) => Object.keys(input).at(-1) === name;
  const given = opened(input.data);
  const set = asSet(isFields(given) ? given : {});
  if (isOpen('data')) set.pop();
  const data = set.reduce<Data>((all, [path, value]) => put(all, path, value).data, {});
  const page = Object.hasOwn(input, 'page') ? pageOf(opened(input.page), isOpen('page')) : null;
  return { title: typeof input.title === 'string' ? input.title : '', data, page, isEmpty: page !== null && !hasSomething(page), ...drawingOf(opened(input.drawing ?? []), isOpen('drawing') || !Object.hasOwn(input, 'drawing'), data) };
}

/** Some write an object as text. */
const opened = (value: unknown): unknown => (typeof value === 'string' && /^\s*(?:\{|\[\s*[[{"])/.test(value) ? closeTail(value) : value);

/**
 * The pieces of a drawing up to the first one that is not whole, or waits for something: how high that will be nobody knows, so what stands
 * under it would have to move.
 */
function drawingOf(given: unknown, isOpen: boolean, data: Data): { drawing: unknown; hasRest: boolean } {
  let hasRest = isOpen;
  let isOver = false;
  const hold = () => void ([hasRest, isOver] = [true, true]);
  const isMissing = (place: unknown) => typeof place === 'string' && /^(?:\/[^/]+)+$/.test(place) && read(data, place) === undefined;

  function list(all: unknown[], isOpen: boolean): unknown[] {
    const whole: unknown[] = [];
    for (const [index, one] of all.entries()) {
      const its = take(one, isOpen && index === all.length - 1);
      if (its !== undefined) whole.push(its);
      if (isOver) break;
    }
    return whole;
  }

  /** Undefined: nothing of it can stand there yet. */
  function take(one: unknown, isOpen: boolean): unknown {
    if (Array.isArray(one)) return list(one, isOpen);
    const name = isFields(one) ? Object.keys(one).find((word) => Object.hasOwn(parts, word)) : undefined;
    if (!isFields(one) || !name) return isOpen || (typeof one === 'string' && isMissing(one.match(wholePlace)?.[1])) ? hold() : one;
    const value = one[name];
    const { is } = parts[name]!;
    // What it takes may come after what is in it, and then change how that stands.
    const mayGrow = Object.keys(one).at(-1) === name && { tabs: true, column: Array.isArray(value) && !JSON.stringify(value).includes('{./'), card: one.title !== undefined, grid: one.columns !== undefined && one.each === undefined }[name];
    if (isOpen && !mayGrow) return hold();
    if (is === 'pictures' || name === 'picture' || isMissing(one.each) || (typeof value === 'string' && isMissing(value.match(wholePlace)?.[1]))) return hold();
    if (is === 'tabs' && isFields(value)) {
      const tabs = Object.entries(value);
      const whole = tabs.flatMap(([title, part], index) => { const its = isOver ? undefined : take(part, isOpen && index === tabs.length - 1); return its === undefined ? [] : [[title, its]]; });
      return whole.length > 0 ? { ...one, [name]: Object.fromEntries(whole) } : hold();
    }
    if (is !== 'parts') return one;
    const inside = take(value, isOpen);
    return inside === undefined || ((isOpen || isOver) && Array.isArray(inside) && inside.length === 0) ? hold() : { ...one, [name]: inside };
  }

  if (isPlain(given)) return { drawing: isOpen ? [] : given, hasRest: isOpen };
  const drawing = take(given, isOpen) ?? [];
  return { drawing, hasRest };
}

function pageOf(given: unknown, isOpen: boolean): Page {
  if (!isFields(given)) return typeof given === 'string' ? withoutScripts(given) : '';
  const { script: _, ...page } = given;
  const last = Object.keys(given).at(-1);
  if (isOpen && last !== undefined && last !== 'body') delete page[last];
  // Without a body it would be no page; here it is one of which nothing is to be seen.
  return readPage({ ...page, body: typeof page.body === 'string' ? withoutScripts(page.body) || ' ' : ' ' }, null).page;
}

/** So that it does not change while only its script is written. That none runs before the page is whole is the matter of `asServed`. */
const withoutScripts = (html: string) => html.replace(/<script\b[^]*?(?:<\/script>|$)/gi, '');

/** What is only said about a page, or how it looks, is not to be seen yet. */
const hasSomething = (page: Page): boolean =>
  (typeof page === 'string' ? page : (page.body ?? '')).replace(/<!--[^]*?(?:-->|$)|<(style|title)\b[^]*?(?:<\/\1>|$)|<\/?(?:!doctype|html|head|body|meta|link)\b[^>]*(?:>|$)|<[^>]*$/gi, '').trim() !== '';

/**
 * JSON that is still being written, as far as it is known: what is open at its end is closed, for show only. A text goes to where it is, a name
 * without its value is left out. Undefined: nothing can be told yet.
 */
export function closeTail(text: string): unknown {
  const open: string[] = [];
  let inText = false;
  /** Up to here everything is whole, and what closes it. */
  let whole = { at: 0, by: '' };
  const isWhole = (at: number) => (whole = { at, by: open.toReversed().join('') });
  for (let at = 0; at < text.length; at++) {
    const sign = text[at]!;
    if (inText) {
      if (sign === '\\') at++;
      else if (sign === '"') inText = false;
    } else if (sign === '"') inText = true;
    else if (sign === '{' || sign === '[') {
      open.push(sign === '{' ? '}' : ']');
      isWhole(at + 1);
    } else if (sign === '}' || sign === ']') {
      open.pop();
      isWhole(at + 1);
    } else if (sign === ',') isWhole(at);
  }
  const closers = open.toReversed().join('');
  const tail = text.replace(/\\(?:u[\da-f]{0,3})?$/i, '');
  // A name whose value is missing cannot be closed; then the last whole place has to do.
  return parse(inText ? `${tail}"${closers}` : text + closers) ?? parse(text.slice(0, whole.at) + whole.by);
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
