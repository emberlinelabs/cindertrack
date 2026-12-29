import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { boxOf } from '../antigravity/box.ts';
import { newFolder } from './help.ts';

/**
 * A program with a box: ⌃G opens the editor on what stands in it, and only `slow` ms later it has taken what the editor left. `opens`: a command in the place
 * of that editor, which has it as `$0`; the key does not wait for it, as over the real line.
 */
function program({ slow = 0, isShut = () => false, opens }: { slow?: number; isShut?(): boolean; opens?: string } = {}) {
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
        const env = { CINDERTRACK_OWN_EDITOR: 'true', PATH: process.env.PATH };
        if (opens) {
          execFile('sh', ['-c', opens, box.editor, file], { env }, () => (it.text = readFileSync(file, 'utf8')));
          return true;
        }
        await new Promise((resolve) => execFile(box.editor, [file], { env }, resolve));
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

test('where something else is open nothing is sent, and a line that could not go back goes back later', async (t) => {
  let isShut = true;
  const { it, box, send } = program({ isShut: () => isShut });
  // The program itself has the way to our editor among its settings, and is no editor.
  const its = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)', '--', JSON.stringify({ editor: box.editor })], { stdio: 'ignore' });
  t.after(() => its.kill());
  await once(its, 'spawn');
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

test('an editor that takes two seconds to start is waited for, and the words are sent', async () => {
  const { it, send } = program({ opens: 'test -e "$1.seen" || { : > "$1.seen"; sleep 2; }; "$0" "$1"' });
  it.text = 'half';
  assert.equal(await send('mine'), true);
  assert.deepEqual(it.sent, ['mine']);
  // The program takes what the last editor left once that has ended, which nobody waits for.
  for (const end = Date.now() + 10_000; it.text !== 'half' && Date.now() < end; ) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(it.text, 'half');
});

test('an editor that takes the order and dies holds up nobody: nothing is sent, and the keys are let go', async () => {
  const { it, send } = program({ opens: 'mv "${0%/*}/next" "${0%/*}/taken"' });
  await assert.rejects(send('mine'), { code: 'not-taken' });
  assert.deepEqual([it.sent, it.holds.at(-1)], [[], 'go']);
});

test('what the person writes while words are sent stays, behind what they had begun', async () => {
  // Their keys are held back for a few seconds only.
  const { it, box } = program();
  it.text = 'half';
  const isHeard = () => ((it.text ||= 'and more'), true);
  assert.equal(await box.send('mine', isHeard, () => false), true);
  assert.deepEqual([it.sent, it.text], [['mine'], 'half\nand more']);

  it.text = 'half';
  const isCalledOff = () => ((it.text += ' and more'), true);
  await assert.rejects(box.send('mine', () => false, isCalledOff), { code: 'stopped' });
  assert.equal(it.text, 'half\nand more');
});
