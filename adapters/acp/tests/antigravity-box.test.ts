import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { boxOf } from '../antigravity/box.ts';
import { newFolder } from './help.ts';

/** A program with a box: ⌃G opens the editor on what stands in it, and only `slow` ms later it has taken what the editor left. */
function program({ slow = 0, isShut = () => false }: { slow?: number; isShut?(): boolean } = {}) {
  const folder = mkdtempSync(path.join(newFolder(), 'box-'));
  const it = { text: '', sent: [] as string[], holds: [] as string[] };
  const box = boxOf(folder, {
    async hold(how) { it.holds.push(how); },
    async press(keys) {
      if (isShut()) return true;
      if (keys === '\r') {
        if (it.text) it.sent.push(it.text);
        it.text = '';
      } else if (keys === '\x07') {
        const file = path.join(folder, 'prompt.txt');
        writeFileSync(file, it.text);
        await new Promise((resolve) => execFile(box.editor, [file], { env: { CINDERTRACK_OWN_EDITOR: 'true', PATH: process.env.PATH } }, resolve));
        const text = readFileSync(file, 'utf8');
        if (slow) setTimeout(() => (it.text = text), slow);
        else it.text = text;
      } else it.text += keys;
      return true;
    },
  });
  const send = (words: string) => { const count = it.sent.length; return box.send(words, () => it.sent.length > count, () => false); };
  return { it, box, send };
}

test('the words are sent, and what the person had begun to write stands there again', async () => {
  const { it, send } = program();
  it.text = 'half a line';
  assert.equal(await send('one\ntwo\\'), true);
  assert.deepEqual([it.sent, it.text, it.holds], [['one\ntwo\\ '], 'half a line', ['back', 'go']]);
});

test('a program that takes the words late is sent ours alone, once, and has the line of the person again', async () => {
  await Promise.all([30, 90, 150, 300].flatMap((slow) => ['half a line', ''].map(async (draft) => {
    const { it, send } = program({ slow });
    it.text = draft;
    await send('mine');
    // Whatever is still on its way to the box has come by then.
    await new Promise((resolve) => setTimeout(resolve, 2 * slow));
    assert.deepEqual([it.sent, it.text], [['mine'], draft], `taken ${slow} ms later`);
  })));
});

test('where something else is open nothing is sent, and a line that could not go back goes back later', async () => {
  let isShut = true;
  const { it, box, send } = program({ isShut: () => isShut });
  it.text = 'half';
  await assert.rejects(send('mine'), { code: 'not-taken' });
  assert.deepEqual([it.sent, it.text], [[], 'half']);
  isShut = false;
  const press = box.send('/menu', (): boolean => { isShut ||= it.sent.length > 0; return false; }, () => false);
  assert.equal(await press, false);
  assert.deepEqual([it.sent, it.text], [['/menu'], '']);
  isShut = false;
  await box.look();
  assert.equal(it.text, 'half');
});

test('words of ours that could not be taken out of the box are no line of the person, and what they have written since stays', async () => {
  let isShut = false;
  const { it, box, send } = program({ isShut: () => isShut });
  // The agent begins to work by itself just before the key.
  await assert.rejects(box.send('mine', () => false, () => (isShut = true)), { code: 'stopped' });
  assert.equal(it.text, 'mine');
  isShut = false;
  await send('mine again');
  assert.deepEqual([it.sent, it.text], [['mine again'], '']);

  it.text = 'half';
  await assert.rejects(box.send('mine', () => false, () => (isShut = true)), { code: 'stopped' });
  [isShut, it.text] = [false, 'and more'];
  await box.look();
  assert.deepEqual([it.sent, it.text], [['mine again'], 'half\nand more']);
});
