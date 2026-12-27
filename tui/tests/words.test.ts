// The texts and the shapes `ct` lives on: every text it asks for is there with just its holes, none of ours is left over, and the examples it reads are those of the protocol.
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { Texts } from '../../protocol/words.ts';
import { filesOf, formsIn } from '../../tests/word-files.ts';
import { kept, written } from './examples.ts';

const code = globSync('src/**/*.rs', { cwd: path.join(import.meta.dirname, '..') }).map((file) => readFileSync(path.join(import.meta.dirname, '..', file), 'utf8'));
const [ours, web] = [formsIn(filesOf('tui/words', 'en') as Texts), formsIn(filesOf('web/words', 'en') as Texts)];
const all = new Map([...web, ...ours]);
const groups = new Set([...all.keys()].map((key) => key.split('.')[0]!));
const inCode = code.flatMap((text) => [...text.matchAll(/"([a-z]+(?:\.[A-Za-z0-9-]+)+)"/g)].map(([, key]) => key!)).filter((key) => groups.has(key.split('.')[0]!));
/** `t!(&format!("act.own.{own}.doing"))`: what stands before the first hole. */
const begun = code.flatMap((text) => [...text.matchAll(/"([a-z]+(?:\.[A-Za-z0-9-]+)*\.)\{/g)].map(([, start]) => start!));

test('every text it asks for is there', () => {
  const gone = [...new Set(inCode)].filter((key) => !all.has(key) && ![...all.keys()].some((one) => one.startsWith(`${key}.`)));
  assert.deepEqual(gone, []);
  assert.deepEqual([...new Set(begun)].filter((start) => groups.has(start.split('.')[0]!) && ![...all.keys()].some((key) => key.startsWith(start))), []);
});

/** `t!("list.more", count = 3)`: its key and the names of what goes into it. */
function* asked(text: string): Generator<[key: string, names: string[]]> {
  for (const { index, 1: key } of text.matchAll(/t!\("([\w.-]+)"/g)) {
    let [at, depth, inText] = [index + 3, 1, false];
    const names: string[] = [];
    for (let last = at; depth > 0 && at < text.length; at++) {
      const sign = text[at]!;
      if (inText) { if (sign === '\\') at++; else if (sign === '"') inText = false; continue; }
      if (sign === '"') inText = true;
      else if ('([{'.includes(sign)) depth++;
      else if (')]}'.includes(sign)) depth--;
      if ((sign === ',' && depth === 1) || depth === 0) {
        const name = text.slice(last, at).match(/^,?\s*(\w+) = /)?.[1];
        if (name) names.push(name);
        last = at;
      }
    }
    yield [key!, names];
  }
}
test('what goes into a text is what it has room for', () => {
  const wrong = code.flatMap((text) => [...asked(text)]).flatMap(([key, names]) => {
    const forms = all.get(key);
    if (!forms) return [];
    const holes = new Set([...forms.other!.matchAll(/\{(\w+)\}/g)].map(([, name]) => name!));
    // A number may choose the form without being said.
    const [lacks, over] = [[...holes].filter((name) => !names.includes(name)), names.filter((name) => !holes.has(name) && name !== 'count')];
    return lacks.length + over.length > 0 ? [`${key}: lacks ${lacks.join()}, has no room for ${over.join()}`] : [];
  });
  assert.deepEqual(wrong, []);
});

test('no text of ours is left over', () => {
  assert.deepEqual([...ours.keys()].filter((key) => !inCode.includes(key) && !begun.some((start) => key.startsWith(start))), []);
});

test('the examples it is tested with are what the protocol says now', () => {
  assert.ok(written() === kept(), 'The protocol has changed: node tui/tests/examples.ts --write, cargo test in tui/, then see what of it ct should show');
});
