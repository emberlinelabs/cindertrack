import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { levels } from '../../goals/levels.ts';
import { readSkill, skillsFor } from '../choose.ts';
import { fillShelf, ourSkills, shelfOf } from '../shelf.ts';
import { readWords, writeWords } from '../words.ts';

function world(t: TestContext) {
  const home = mkdtempSync(path.join(tmpdir(), 'skill-words-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const shelf = shelfOf(home);
  fillShelf(shelf);
  const lean = () => skillsFor(levels.saver, { path: path.join(home, 'project') }, shelf).find(({ id }) => id === 'lean')!;
  return { shelf, lean, own: path.join(shelf.own, 'lean') };
}
const ours = readSkill(path.join(ourSkills, 'lean'));

test('the words of a skill are changed and agents get them, under the name and the description they find it by', (t) => {
  const { shelf, lean } = world(t);
  const first = readWords(shelf, 'lean');
  assert.deepEqual([first.text, first.edited], [ours.body, false]);
  const mine = writeWords(shelf, 'lean', { version: first.version, text: '# Mine\r\n\r\n---\r\nShort.\r\n' });
  assert.deepEqual([mine.text, mine.edited], ['# Mine\n\n---\nShort.', true]);
  assert.deepEqual(readWords(shelf, 'lean'), mine);
  assert.equal(lean().from, 'own');
  assert.deepEqual(readSkill(lean().folder), { name: 'lean', description: ours.description, body: '# Mine\n\n---\nShort.' });
  assert.equal(readWords(shelf, 'land').edited, false);
});

test('the original is back for the next chat, and one that began with the own words still finds them where it was told', (t) => {
  const { shelf, lean, own } = world(t);
  const mine = writeWords(shelf, 'lean', { version: readWords(shelf, 'lean').version, text: 'Mine.' });
  const back = writeWords(shelf, 'lean', { version: mine.version, text: null });
  assert.deepEqual([back.text, back.edited, lean().from], [ours.body, false, 'ours']);
  assert.equal(readSkill(own).body, 'Mine.');
  assert.deepEqual(writeWords(shelf, 'lean', { version: back.version, text: null }), back, 'twice does nothing more');
  const again = writeWords(shelf, 'lean', { version: back.version, text: 'Mine again.' });
  assert.deepEqual([again.edited, lean().from, readSkill(own).body], [true, 'own', 'Mine again.']);
});

test('the original of one never changed stays without a copy', (t) => {
  const { shelf, own } = world(t);
  writeWords(shelf, 'lean', { version: readWords(shelf, 'lean').version, text: null });
  assert.equal(existsSync(own), false);
});

test('the words of the original, saved as they are, are the original: updates go on', (t) => {
  const { shelf, own, lean } = world(t);
  const same = writeWords(shelf, 'lean', { version: readWords(shelf, 'lean').version, text: `${ours.body}\n\n` });
  assert.deepEqual([same.edited, existsSync(own)], [false, false]);
  const mine = writeWords(shelf, 'lean', { version: same.version, text: 'Mine.' });
  assert.equal(writeWords(shelf, 'lean', { version: mine.version, text: ours.body }).edited, false);
  assert.equal(lean().from, 'ours');
});

test('the words of a new original count as that, also under the description of the version before', (t) => {
  const { shelf, own, lean } = world(t);
  mkdirSync(own, { recursive: true });
  writeFileSync(path.join(own, 'SKILL.md'), '---\nname: lean\ndescription: As it was once.\n---\n\nMine.\n');
  assert.equal(writeWords(shelf, 'lean', { version: readWords(shelf, 'lean').version, text: ours.body }).edited, false);
  assert.equal(lean().from, 'ours');
});

test('who saves over words they have not seen is refused, and nothing is written', (t) => {
  const { shelf } = world(t);
  const { version } = readWords(shelf, 'lean');
  writeWords(shelf, 'lean', { version, text: 'From the phone.' });
  for (const text of ['From the desk.', null]) assert.throws(() => writeWords(shelf, 'lean', { version, text }), { status: 409, code: 'changed' });
  assert.equal(readWords(shelf, 'lean').text, 'From the phone.');
});

test('a description somebody wrote into the copy by hand stays when the words are changed in the app', (t) => {
  const { shelf, own } = world(t);
  mkdirSync(own, { recursive: true });
  writeFileSync(path.join(own, 'SKILL.md'), '---\nname: lean\ndescription: By hand.\n---\n\nOld.\n');
  const { version, text } = readWords(shelf, 'lean');
  assert.equal(text, 'Old.');
  writeWords(shelf, 'lean', { version, text: 'New.' });
  assert.equal(readFileSync(path.join(own, 'SKILL.md'), 'utf8'), '---\nname: lean\ndescription: By hand.\n---\n\nNew.\n');
});
