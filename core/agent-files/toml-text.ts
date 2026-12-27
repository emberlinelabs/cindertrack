import type { Json } from '../../adapters/places.ts';
import { BrokenText } from './broken-text.ts';
import { addPiece, removePiece, splice, type Piece } from './pieces.ts';

/** TOML 1.0, read with the place of everything, so that one value can be changed and the rest stays as it is. */

type Way = (string | number)[];
interface Member extends Piece {
  way: Way;
  value: Node;
}
interface Node {
  kind: 'table' | 'list' | 'plain';
  start: number;
  end: number;
  pieces: Member[];
  value: unknown;
}
/** A line `[a.b]` or `[[a.b]]`, or a line `a.b = value`. */
interface Line {
  /** The whole way from the top, places in lists among it. */
  way: Way;
  start: number;
  /** Behind its comment, before the line end. */
  end: number;
  /** Null: a line in brackets. */
  value: Node | null;
  isRow: boolean;
}

const same = (a: Way, b: Way) => a.length === b.length && a.every((one, index) => one === b[index]);
const isBelow = (way: Way, top: Way) => same(way.slice(0, top.length), top);
const bareKey = /[\w-]+/y;
const plain = /[\w+.:-]+(?: \d\d:[\w+.:-]+)?/y;
const letters: Record<string, string> = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\x1b', '"': '"', '\\': '\\' };

type Group = Map<string, unknown>;
interface Read {
  lines: Line[];
  root: Group;
}

function scan(source: string): Read {
  let at = 0;
  const fail = (where = at): never => {
    throw new BrokenText(source, where);
  };
  const take = (form: RegExp): string | null => {
    form.lastIndex = at;
    const found = form.exec(source)?.[0] ?? null;
    if (found !== null) at += found.length;
    return found;
  };
  const blanks = () => take(/[ \t]*/y);
  const anySpace = () => take(/(?:\s|#[^\n]*)*/y);
  const endOfLine = () => {
    blanks();
    take(/#[^\n]*/y);
    if (at < source.length && source[at] !== '\n') fail();
  };

  function string(): string {
    const start = at;
    const quote = source[at]!;
    const isLong = source.startsWith(quote.repeat(3), at);
    at += isLong ? 3 : 1;
    if (isLong) take(/\n/y);
    let result = '';
    for (;;) {
      const sign = source[at];
      if (sign === undefined || (sign === '\n' && !isLong)) return fail(start);
      if (sign === quote) {
        if (!isLong) {
          at++;
          return result;
        }
        const run = take(quote === '"' ? /"+/y : /'+/y)!.length;
        if (run >= 3) return run > 5 ? fail(start) : result + quote.repeat(run - 3);
        result += quote.repeat(run);
      } else if (sign === '\\' && quote === '"') {
        at++;
        if (isLong && take(/[ \t]*\n\s*/y) !== null) continue;
        const code = take(/x[\da-fA-F]{2}|u[\da-fA-F]{4}|U[\da-fA-F]{8}/y);
        const number = code && Number.parseInt(code.slice(1), 16);
        if (number !== null && (number as number) > 0x10ffff) fail();
        result += code ? String.fromCodePoint(number as number) : (letters[source[at++] ?? ''] ?? fail(start));
      } else {
        result += sign;
        at++;
      }
    }
  }

  function key(): string[] {
    const names: string[] = [];
    do {
      blanks();
      names.push(source[at] === '"' || source[at] === "'" ? string() : (take(bareKey) ?? fail()));
      blanks();
    } while (take(/\./y));
    return names;
  }

  function value(): Node {
    const start = at;
    const sign = source[at];
    if (sign === '"' || sign === "'") {
      const text = string();
      return { kind: 'plain', start, end: at, pieces: [], value: text };
    }
    if (sign !== '[' && sign !== '{') {
      const read = plainOf(take(plain) ?? fail());
      return { kind: 'plain', start, end: at, pieces: [], value: read === undefined ? fail(start) : read };
    }
    const isList = sign === '[';
    const pieces: Member[] = [];
    const inside: Group = new Map();
    at++;
    for (anySpace(); source[at] !== (isList ? ']' : '}'); anySpace()) {
      if (pieces.at(-1)?.comma === null || at >= source.length) fail(at < source.length ? at : start);
      const from = at;
      let way: Way = [pieces.length];
      if (!isList) {
        way = key();
        if (!take(/=/y)) fail();
        blanks();
      }
      const one = value();
      if (!isList) into(inside, way as string[], one.value, from);
      const piece: Member = { way, value: one, start: from, end: at, comma: null };
      pieces.push(piece);
      anySpace();
      if (source[at] === ',') piece.comma = at++;
    }
    at++;
    return { kind: isList ? 'list' : 'table', start, end: at, pieces, value: isList ? pieces.map((piece) => piece.value.value) : inside };
  }

  const root: Group = new Map();
  /** Tables that stand between brackets already, and those that `a.b = 1` made. */
  const named = new Set<unknown>();
  const dotted = new Set<unknown>();
  const inRows = new Set<unknown>();

  function into(group: Group, names: string[], one: unknown, where: number): void {
    let inside = group;
    for (const name of names.slice(0, -1)) {
      const next = inside.get(name) ?? new Map();
      if (!(next instanceof Map) || (inside.has(name) && !dotted.has(next))) fail(where);
      dotted.add(next);
      inside.set(name, next);
      inside = next as Group;
    }
    if (inside.has(names.at(-1)!)) fail(where);
    inside.set(names.at(-1)!, one);
  }

  const lines: Line[] = [];
  let table = root;
  let top: Way = [];
  for (anySpace(); at < source.length; anySpace()) {
    const start = at;
    if (source[at] !== '[') {
      const names = key();
      if (!take(/=/y)) fail();
      blanks();
      const one = value();
      into(table, names, one.value, start);
      endOfLine();
      lines.push({ way: [...top, ...names], start, end: at, value: one, isRow: false });
      continue;
    }
    const isRow = Boolean(take(/\[\[/y)) || !take(/\[/y);
    const names = key();
    if (!take(isRow ? /\]\]/y : /\]/y)) fail(start);
    endOfLine();
    table = root;
    top = [];
    for (const [index, name] of names.entries()) {
      const isLast = index === names.length - 1;
      top.push(name);
      let next = table.get(name);
      if (isLast && isRow) {
        if (next === undefined) inRows.add((next = []));
        if (!inRows.has(next)) fail(start);
        (next as Group[]).push(new Map());
      }
      if (next === undefined) next = new Map();
      if (!table.has(name)) table.set(name, next);
      if (inRows.has(next)) {
        if (isLast && !isRow) fail(start);
        top.push((next as Group[]).length - 1);
        next = (next as Group[]).at(-1);
      }
      // A table in braces is closed: nothing is added to it from outside.
      if (!(next instanceof Map) || lines.some((line) => line.value?.value === next) || (isLast && !isRow && (named.has(next) || dotted.has(next)))) fail(start);
      if (isLast) named.add(next);
      table = next as Group;
    }
    lines.push({ way: top, start, end: at, value: null, isRow });
  }
  return { lines, root };
}

function plainOf(written: string): unknown {
  if (written === 'true' || written === 'false') return written === 'true';
  // Times stay as they are written: nothing here reckons with them.
  if (/^\d{4}-\d\d-\d\d(?:[Tt ]\d\d:\d\d.*)?$|^\d\d:\d\d(?::.*)?$/.test(written)) return written;
  if (/^[+-]?(?:inf|nan)$/.test(written)) return written.endsWith('nan') ? NaN : written.startsWith('-') ? -Infinity : Infinity;
  const number = written.replace(/(?<=[\da-fA-F])_(?=[\da-fA-F])/g, '');
  return /^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$|^0(?:x[\da-fA-F]+|o[0-7]+|b[01]+)$/.test(number) ? Number(number) : undefined;
}

const toFields = (value: unknown): unknown =>
  value instanceof Map ? Object.fromEntries([...value].map(([name, one]) => [name, toFields(one)])) : Array.isArray(value) ? value.map(toFields) : value;

export const readToml = (source: string): unknown => toFields(scan(source).root);

export function putToml(source: string, way: Way, value: Json | undefined): string {
  const { lines, root } = scan(source);
  // On one line, or in braces and brackets of one.
  const line = lines.find((one) => one.value && isBelow(way, one.way));
  if (line) return inValue(source, line.value!, way.slice(line.way.length), value, line, lines);

  const below = lines.filter((one) => isBelow(one.way, way));
  if (value === undefined) {
    // From the last one on, so that the places before stay right. What stands between two that go, goes too.
    const runs: { start: number; end: number }[] = [];
    for (const [index, one] of lines.entries()) {
      if (!below.includes(one)) continue;
      if (index > 0 && below.includes(lines[index - 1]!)) runs.at(-1)!.end = one.end;
      else runs.push({ start: one.start, end: one.end });
    }
    return runs.reduceRight(withoutLines, source);
  }
  if (below.length > 0) return putToml(putToml(source, way, undefined), way, value);
  return addTo(source, lines, root, way, value);
}

function inValue(source: string, node: Node, way: Way, value: Json | undefined, line: Line, lines: Line[]): string {
  if (way.length === 0) return value === undefined ? withoutLines(source, line) : splice(source, node.start, node.end, write(value));
  const index = node.pieces.findIndex((piece) => isBelow(way, piece.way));
  const piece = node.pieces[index];
  if (piece) {
    if (value === undefined && piece.way.length === way.length) return removePiece(source, node, index);
    return inValue(source, piece.value, way.slice(piece.way.length), value, line, lines);
  }
  const under = node.pieces.filter((one) => isBelow(one.way, way));
  if (value === undefined) {
    const last = node.pieces.lastIndexOf(under.at(-1)!);
    return last < 0 ? source : putToml(removePiece(source, node, last), [...line.way, ...way], undefined);
  }
  if (node.kind !== (typeof way[0] === 'number' ? 'list' : 'table') || under.length > 0) throw new BrokenText(source, node.start);
  const [name, ...rest] = way;
  const isList = typeof name === 'number';
  const written = (isList ? '' : `${nameOf(name as string)} = `) + write(wrap(rest, value));
  // The spaces that stand inside empty braces go with them.
  return node.pieces.length === 0 && !isList ? splice(source, node.start, node.end, `{ ${written} }`) : addPiece(source, node, '  ', false, () => written);
}

const wrap = (way: Way, value: Json) => way.reduceRight<Json>((inside, one) => (typeof one === 'number' ? [inside] : { [one]: inside }), value);

function withoutLines(source: string, { start, end }: { start: number; end: number }): string {
  const from = source.lastIndexOf('\n', start - 1) + 1;
  // Empty lines behind it go where there is one before it. A comment above it stays, and stays apart from what follows.
  const isAfterGap = from === 0 || /\n[ \t]*\n$/.test(source.slice(0, from));
  const gap = isAfterGap ? /\n(?:[ \t]*\n)*/y : /\n?/y;
  gap.lastIndex = end;
  return splice(source, from, end + (gap.exec(source)?.[0].length ?? 0), '');
}

function addTo(source: string, lines: Line[], root: Group, way: Way, value: Json): string {
  const parent = way.slice(0, -1);
  const name = way.at(-1)!;
  const isGroup = typeof value === 'object' && value !== null && !Array.isArray(value);
  if (typeof name === 'number') {
    // A list that is not there yet, or one of tables.
    if (!isGroup) return putToml(source, parent, [value]);
    return addTable(source, lines, parent, value, true);
  }
  if (isGroup && way.length <= 2) return addTable(source, lines, way, value, false);

  const written = (from: Way) => `${way.slice(from.length).map((one) => nameOf(String(one))).join('.')} = ${write(value)}`;
  const heads = lines.filter((one) => !one.value);
  const head = heads.find((one) => same(one.way, parent));
  if (head || parent.length === 0) {
    const next = heads.find((one) => !head || one.start > head.start);
    const inTable = lines.filter((one) => one.value && (!head || one.start > head.start) && (!next || one.start < next.start));
    const last = inTable.at(-1) ?? head;
    if (last) return splice(source, last.end, last.end, `\n${written(parent)}`);
    // Nothing stands at the top yet: before the first table, but behind what is said about the file.
    return next ? splice(source, next.start, next.start, `${written(parent)}\n\n`) : `${ended(source)}${written(parent)}\n`;
  }
  // `a.b = 1` has made this table; it cannot be opened with brackets any more.
  const headOf = (one: Line) => heads.findLast((other) => other.start < one.start)?.way ?? [];
  const beside = lines.find((one) => one.value && isBelow(one.way, parent) && headOf(one).length < parent.length);
  if (beside) return splice(source, beside.end, beside.end, `\n${written(headOf(beside))}`);
  if (groupAt(root, parent) === null) throw new BrokenText(source, 0);
  return addTable(source, lines, parent, { [name]: value }, false);
}

/** Null: something else than a table stands on the way. */
function groupAt(root: Group, way: Way): unknown {
  let inside: unknown = root;
  for (const name of way) {
    if (inside instanceof Map) inside = inside.get(String(name));
    else if (Array.isArray(inside)) inside = inside[Number(name)];
    else return null;
    if (inside === undefined) return undefined;
  }
  return inside instanceof Map ? inside : null;
}

function addTable(source: string, lines: Line[], way: Way, value: { [name: string]: Json }, isRow: boolean): string {
  const names = way.filter((one) => typeof one === 'string').map(nameOf).join('.');
  const text = [isRow ? `[[${names}]]` : `[${names}]`, ...Object.entries(value).map(([name, one]) => `${nameOf(name)} = ${write(one)}`)].join('\n');
  // Behind its brothers and sisters, if there are any: rows of one list have to stay in their order.
  const above = isRow ? way : way.slice(0, -1);
  const isInside = (one: Line) => above.length > 0 && isBelow(one.way, above);
  const beside = lines.findLast((one) => isInside(one) && lines.some((head) => !head.value && head.start <= one.start));
  if (beside) return splice(source, beside.end, beside.end, `\n\n${text}${source.length === beside.end ? '\n' : ''}`);
  const before = ended(source);
  return `${before}${before.trim() ? '\n' : ''}${text}\n`;
}

const ended = (source: string) => (source === '' || source.endsWith('\n') ? source : `${source}\n`);
const nameOf = (name: string) => (/^[\w-]+$/.test(name) ? name : quoted(name));
// What JSON writes is TOML too, but for one sign that has to be hidden here.
const quoted = (text: string) => JSON.stringify(text.toWellFormed()).replaceAll('\x7f', '\\u007f');

function write(value: Json): string {
  if (typeof value === 'string') {
    if (!value.includes('\n')) return quoted(value);
    const inside = quoted(value).slice(1, -1).replace(/\\\\|\\n|\\"/g, (sign) => (sign === '\\n' ? '\n' : sign === '\\"' ? '"' : sign));
    return `"""\n${inside.replace(/"(?="")|"$/g, '\\"')}"""`;
  }
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return `[${value.map(write).join(', ')}]`;
  if (value === null) throw new TypeError('TOML has no word for nothing');
  const inside = Object.entries(value).map(([name, one]) => `${nameOf(name)} = ${write(one)}`);
  return inside.length > 0 ? `{ ${inside.join(', ')} }` : '{}';
}
