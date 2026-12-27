import type { Json } from '../../adapters/places.ts';
import { BrokenText } from './broken-text.ts';
import { addPiece, removePiece, splice, type Bracket, type Piece } from './pieces.ts';

/** JSON as programs keep it in settings: with comments and with a comma behind the last value. */

interface Member extends Piece {
  key: string | null;
  value: Node;
}
interface Node extends Bracket {
  kind: 'object' | 'array' | 'plain';
  pieces: Member[];
}
interface Read {
  root: Node | null;
  /** The same text without what JSON itself does not know, sign for sign. */
  bare: string;
}

const space = /(?:\s|\/\/[^\n]*|\/\*[^]*?\*\/)*/y;
const text = /"(?:[^"\\\n]|\\.)*"/y;
const plain = /[\w.+-]+/y;

function scan(source: string): Read {
  let at = 0;
  const cuts: [number, number][] = [];
  const fail = (where = at): never => {
    throw new BrokenText(source, where);
  };
  const skip = () => {
    space.lastIndex = at;
    space.exec(source);
    if (space.lastIndex > at) cuts.push([at, space.lastIndex]);
    at = space.lastIndex;
  };
  const token = (form: RegExp) => {
    form.lastIndex = at;
    const [found] = form.exec(source) ?? fail();
    at += found.length;
    return found;
  };
  const parse = (written: string, where: number): unknown => {
    try {
      return JSON.parse(written);
    } catch {
      return fail(where);
    }
  };

  function node(): Node {
    const start = at;
    const opening = source[at];
    if (opening !== '{' && opening !== '[') {
      parse(token(opening === '"' ? text : plain), start);
      return { kind: 'plain', start, end: at, pieces: [] };
    }
    const closing = opening === '{' ? '}' : ']';
    const pieces: Member[] = [];
    at++;
    for (skip(); source[at] !== closing; skip()) {
      const before = pieces.at(-1);
      if (before && before.comma === null) fail();
      const from = at;
      let key: string | null = null;
      if (opening === '{') {
        key = parse(token(text), from) as string;
        skip();
        if (source[at] !== ':') fail();
        at++;
        skip();
      }
      const value = node();
      const piece: Member = { key, value, start: from, end: at, comma: null };
      pieces.push(piece);
      skip();
      if (source[at] === ',') piece.comma = at++;
    }
    const comma = pieces.at(-1)?.comma;
    if (comma != null) cuts.push([comma, comma + 1]);
    at++;
    return { kind: opening === '{' ? 'object' : 'array', start, end: at, pieces };
  }

  skip();
  const root = at < source.length ? node() : null;
  skip();
  if (at < source.length) fail();
  let bare = '';
  let done = 0;
  for (const [from, to] of cuts.sort((a, b) => a[0] - b[0])) {
    bare += source.slice(done, from) + ' '.repeat(to - from);
    done = to;
  }
  return { root, bare: bare + source.slice(done) };
}

export function readJson(source: string): unknown {
  const { root, bare } = scan(source);
  return root ? JSON.parse(bare) : {};
}

export function putJson(source: string, way: (string | number)[], value: Json | undefined): string {
  const { root } = scan(source);
  if (!root) return value === undefined ? source : putJson(`{}\n`, way, value);
  const first = root.pieces[0];
  const unit = (first && /\n([ \t]+)$/.exec(source.slice(0, first.start))?.[1]) || '  ';
  let node = root;
  for (const [index, name] of way.entries()) {
    // The last of several with one name is the one that counts.
    const place = typeof name === 'number' ? (node.kind === 'array' ? name : -1) : node.pieces.findLastIndex((piece) => piece.key === name);
    const member = node.pieces[place];
    const isLast = index === way.length - 1;
    if (member) {
      if (isLast && value === undefined) {
        const left = removePiece(source, node, place);
        return typeof name === 'string' ? putJson(left, way, undefined) : left;
      }
      node = member.value;
      continue;
    }
    if (value === undefined) return source;
    // Something else stands where a list or a group has to be. It is somebody's, so it is not written over.
    if (node.kind !== (typeof name === 'number' ? 'array' : 'object')) throw new BrokenText(source, node.start);
    const whole = way.slice(index + 1).reduceRight<Json>((inside, one) => (typeof one === 'number' ? [inside] : { [one]: inside }), value);
    const key = typeof name === 'string' ? `${JSON.stringify(name)}: ` : '';
    return addPiece(source, node, unit, true, (indent) => key + write(whole, unit, indent));
  }
  const isSpread = node.kind === 'plain' || source.slice(node.start, node.end).includes('\n');
  const indent = /^[ \t]*/.exec(source.slice(source.lastIndexOf('\n', node.start - 1) + 1))![0];
  return splice(source, node.start, node.end, write(value!, unit, isSpread ? indent : null));
}

const write = (value: Json, unit: string, indent: string | null) => (indent === null ? JSON.stringify(value) : JSON.stringify(value, null, unit).replaceAll('\n', `\n${indent}`));
