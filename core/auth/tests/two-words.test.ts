import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firsts, seconds, twoWords } from '../two-words.ts';

/** How many letters have to be put in, taken out or changed to make one of the other. */
function apart(one: string, other: string): number {
  let row = Array.from({ length: other.length + 1 }, (_, at) => at);
  for (const [at, letter] of [...one].entries()) {
    const next = [at + 1];
    for (const [to, its] of [...other].entries()) next.push(Math.min(row[to + 1]! + 1, next[to]! + 1, row[to]! + Number(letter !== its)));
    row = next;
  }
  return row.at(-1)!;
}

test('no word is taken for another one, read in a hurry or aloud over a telephone', () => {
  const all = [...firsts, ...seconds];
  for (const [at, one] of all.entries()) {
    assert.match(one, /^[a-z]{3,9}$/);
    for (const other of all.slice(at + 1)) assert.ok(apart(one, other) >= 3 && one.slice(0, 3) !== other.slice(0, 3), `${one}, ${other}`);
  }
  assert.ok(firsts.length * seconds.length > 3000);
});

test('what others show now is not taken again', () => {
  const [[first, another], [second, last]] = [firsts, seconds] as [string[], string[]];
  const taken = [...firsts.slice(1).map((word) => `${word} ${second}`), ...seconds.slice(0, -1).map((word) => `${another} ${word}`)];
  assert.equal(twoWords(taken), `${first} ${seconds.at(-1)}`);
  assert.ok(last);
});
