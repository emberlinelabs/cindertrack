import assert from 'node:assert/strict';
import { test } from 'node:test';

import { readCard } from '../card.ts';
import { lineReader, piecesOf } from '../reader.ts';
import { readLine, textOf, valueAt } from '../rules.ts';
import { wordsFor } from '../words.ts';

const least = { name: 'a', label: 'A', speaks: 'text', program: ['a'], begin: ['-p', { put: 'message' }], permissions: { free: [] } };
const wrongs = (change: object) => {
  try {
    readCard({ ...least, ...change });
    return null;
  } catch (error) {
    return (error as Error).message;
  }
};

test('a card says in words what is wrong with it', () => {
  assert.equal(wrongs({}), null);
  const wrong: [object, RegExp][] = [
    [{ name: '../a' }, /small letters/],
    [{ script: 'x' }, /script: CinderTrack does not know this/],
    [{ permissions: {} }, /at least one/],
    [{ permissions: { read: ['--safe'] } }, /does not put the permission, so it would not hold/],
    [{ begin: [{ put: 'message' }, { put: 'message-file', as: ['-f', '{}'] }] }, /puts the message twice/],
    [{ begin: [{ put: 'model', as: ['--model'] }] }, /has no "\{\}" for the value/],
    [{ begin: [{ put: 'everything' }] }, /begin/],
    [{ goOn: ['--continue'] }, /who chooses the id[^]*does not put the session/],
    [{ speaks: 'lines' }, /no rule finds the words/],
    [{ rules: [{ then: 'nothing' }] }, /only for a card that speaks "lines"/],
    [{ mark: { path: 'M0 0"/><script>', box: 24 } }, /path of an SVG/],
    [{ install: { address: 'javascript:alert(1)' } }, /address/],
    [{ places: { person: { instructions: ['~/../../etc/passwd'] } } }, /stay in there/],
    [{ places: { person: { instructions: ['/etc/passwd'] } } }, /begin with "~\/"/],
    [{ places: { project: { skills: ['../other'] } } }, /within the project/],
    [{ begin: [{ put: 'message' }, { put: 'servers-file', as: ['{}'] }] }, /servers/],
  ];
  for (const [change, pattern] of wrong) assert.match(wrongs(change) ?? 'nothing is wrong', pattern, JSON.stringify(change));
});

test('words: a value stands where it belongs, one that is missing takes its words along, and none becomes an option', () => {
  const parts = ['run', { put: 'model' as const, as: ['--model={}'] }, { put: 'effort' as const, as: ['-e', '{}'] }, { put: 'permission' as const, as: ['{}'] }, { put: 'pictures' as const, as: ['-i', '{}'] }, '--', { put: 'message' as const, as: ['{}'] }];
  assert.deepEqual(wordsFor(parts, { permission: ['--ask'], model: '-m{}$&', effort: null, pictures: ['/a', '/b'], message: '--yolo' }), ['run', '--model=-m{}$&', '--ask', '-i', '/a', '-i', '/b', '--', '--yolo']);
  const bare = [{ put: 'model' as const, as: ['--model', '{}'] }];
  assert.throws(() => wordsFor(bare, { permission: [], model: '--yolo' }), { code: 'looks-like-option' });
  assert.throws(() => wordsFor(bare, { permission: [], model: 'a\0b' }), { code: 'bad-words' });
  assert.throws(() => wordsFor(bare, { permission: [], model: '€'.repeat(100_000) }), { code: 'too-long' });
});

test('lines and the objects in them', () => {
  const lines: string[] = [];
  const reader = lineReader((line) => lines.push(line), () => lines.push('too long'));
  for (const piece of ['a', 'b\nc\r', '\n\n1%\r2%\nlast\u2028one']) reader.push(piece);
  assert.equal(reader.rest(), 'last\u2028one');
  reader.end();
  assert.deepEqual(lines, ['ab', 'c', '', '2%', 'last\u2028one']);
  assert.deepEqual(piecesOf('{"a":"}{"}{"b":{"c":"\\"}"}} end'), [{ json: { a: '}{' } }, { json: { b: { c: '"}' } } }, { text: 'end' }]);
  assert.deepEqual(piecesOf('see {this} and {"a":1'), [{ text: 'see {this} and {"a":1' }]);
  assert.deepEqual(piecesOf('[1,2]'), [{ text: '[1,2]' }]);
  // Looked at again from each bracket, these would take for ever.
  assert.equal(piecesOf('{'.repeat(2_000_000)).length, 1);
  assert.equal(piecesOf('{}x'.repeat(200_000)).length, 400_000);
});

test('a value is only what the line itself holds', () => {
  assert.equal(valueAt({ a: [{ b: 1 }] }, 'a.0.b'), 1);
  assert.equal(valueAt({}, 'constructor.name'), undefined);
  assert.equal(valueAt({ a: 'text' }, 'a.length'), undefined);
  assert.equal(textOf([{ type: 'text', text: 'a' }, 'b', { c: 1 }]), 'a\nb\n{"c":1}');
});

test('a helper of the agent: what it does belongs to the call that began it', () => {
  const card = readCard({ ...least, speaks: 'lines', rules: [{ then: 'words', text: 'text', parent: 'by' }] });
  const [heard] = readLine({ text: 'hello', by: 'call-1' }, card, () => 'n1');
  assert.deepEqual(heard, { type: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hello' }, messageId: 'n1', _meta: { parent: 'call-1' } } });
});
