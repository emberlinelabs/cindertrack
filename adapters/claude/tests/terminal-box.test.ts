// The box of Claude's program without Claude: a program that opens its editor on ⌃G as Claude does, and everything that can come between.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';

import { boxOf } from '../terminal-box.ts';

function open(t: TestContext) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'box-test-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const off = new Set<string | null>();
  let kept = '';
  const it = {
    /** What stands in the box, what was sent out of it, what waits in the queue, and the keys that a question got. */
    text: '', sent: [] as string[], queue: '', chosen: '',
    isAsking: false, isKnown: true, how: 'go' as 'back' | 'aside' | 'go',
    /** The next editor is started and comes to its first line much later, or the key for it lies there unread. */
    nextIs: 'quick' as 'quick' | 'slow' | 'unread',
    /** Called before each key, by its number: a question may open just then. */
    before: (_count: number) => {},
    off: (id: string) => void off.add(id),
    /** What Claude does on ⌃G. */
    edit(): void {
      fs.writeFileSync(prompt, it.text);
      spawnSync(editor, [prompt], { env: environment() });
      it.text = fs.readFileSync(prompt, 'utf8');
    },
    /** The person's own editor was opened. */
    get isOwnOpen() { return fs.existsSync(path.join(folder, 'own')); },
    /** By hand. */
    type(keys: string): void {
      if (it.how === 'back') kept += keys;
      else if (it.isAsking) it.chosen += keys;
      else it.text += keys;
    },
    until: async (ready: () => boolean) => { for (const end = Date.now() + 8_000; !ready(); await pause(5)) if (Date.now() > end) assert.fail(`never: ${ready}. ${JSON.stringify(it)}`); },
  };
  const [editor, prompt] = [path.join(folder, 'editor'), path.join(folder, 'claude-prompt-1.md')];
  const environment = () => ({ ...process.env, ...box.environment({ EDITOR: `touch ${path.join(folder, 'own')}` }) });
  let presses = 0;
  const box = boxOf({
    folder,
    async press(keys) {
      it.before(++presses);
      if (it.isAsking) it.chosen += keys;
      else if (keys === '\r') [it.sent, it.text] = [[...it.sent, it.text.trim()], ''];
      else if (keys === '\x1b[A') [it.text, it.queue] = [it.queue, ''];
      else if (keys === '\x07') {
        const its = it.nextIs;
        it.nextIs = 'quick';
        if (its === 'quick') it.edit();
        if (its === 'slow') {
          fs.writeFileSync(prompt, it.text);
          void once(spawn('/bin/sh', ['-c', 'sleep 2; exec "$0" "$1"', editor, prompt], { env: environment() }), 'exit').then(() => (it.text = fs.readFileSync(prompt, 'utf8')));
        }
      }
      return it.isKnown;
    },
    async hold(how) {
      it.how = how;
      if (how !== 'go') return;
      const keys = kept;
      kept = '';
      it.type(keys);
    },
    isAsking: () => it.isAsking,
    async untilFree(id) {
      for (; ; await pause(5)) {
        if (off.delete(id)) return false;
        if (!it.isAsking) return true;
      }
    },
  });
  const timer = setInterval(box.look, 20);
  t.after(() => clearInterval(timer));
  const send = (words: string) => {
    const count = it.sent.length;
    return box.deliver(words, words, () => it.sent.length > count);
  };
  return Object.assign(it, { box, send });
}

test('a draft of the person stands in the box again after a message', async (t) => {
  const it = open(t);
  it.text = 'half a line';
  await it.send('from the chat');
  assert.deepEqual([it.sent, it.text, it.how], [['from the chat'], 'half a line', 'go']);
});

test('a key of which nobody knows whether it arrived does not leave the words lying in the box', async (t) => {
  const it = open(t);
  [it.text, it.isKnown] = ['half a line', false];
  await it.send('from the chat');
  assert.deepEqual([it.sent, it.text], [['from the chat'], 'half a line']);
});

test('an editor that takes its time to start is waited for: the message goes, and the draft stays', async (t) => {
  const it = open(t);
  [it.text, it.nextIs] = ['half a line', 'slow'];
  await it.send('from the chat');
  assert.deepEqual([it.sent, it.text, it.isOwnOpen], [['from the chat'], 'half a line', false]);
});

test('a key of ours that is read too late opens nothing before the person; the next one is theirs again', async (t) => {
  const it = open(t);
  [it.text, it.nextIs] = ['half a line', 'unread'];
  await assert.rejects(it.send('from the chat'), { code: 'not-taken' });
  it.edit();
  assert.deepEqual([it.isOwnOpen, it.text], [false, 'half a line']);
  it.edit();
  assert.equal(it.isOwnOpen, true);
});

test('a question that opens before the box is reached is waited for, and gets no key that was typed before it', async (t) => {
  const it = open(t);
  it.before = (count) => { if (count === 1) { it.type(' and more'); it.isAsking = true; } };
  it.text = 'half a line';
  const sent = it.send('from the chat');
  await it.until(() => it.how === 'aside');
  // Whoever answers it reaches it.
  it.type('1');
  it.chosen = it.chosen.replaceAll('\x07', '');
  assert.deepEqual([it.chosen, it.sent], ['1', []]);
  it.isAsking = false;
  await sent;
  assert.deepEqual([it.sent, it.text], [['from the chat'], 'half a line and more']);
});

test('a question that opens right after a message leaves the draft and the keys for later', async (t) => {
  const it = open(t);
  // The second key is Enter.
  it.before = (count) => { if (count === 2) it.type(' and more'); };
  it.text = 'half a line';
  const wasSent = it.send('from the chat').then(() => it.sent.length);
  await it.until(() => it.sent.length === 1);
  it.isAsking = true;
  assert.equal(await wasSent, 1);
  assert.deepEqual([it.how, it.chosen.replaceAll('\x07', '')], ['aside', '']);
  it.isAsking = false;
  await it.until(() => it.how === 'go' && it.text === 'half a line and more');
});

test('a message that is called off behind a question does not stay in the box', async (t) => {
  const it = open(t);
  it.before = (count) => { if (count === 1) setImmediate(() => (it.isAsking = true)); };
  it.text = 'half a line';
  const sent = it.send('from the chat');
  await it.until(() => it.how === 'aside');
  assert.match(it.text, /from the chat/);
  it.off('from the chat');
  await assert.rejects(sent, { code: 'stopped' });
  it.isAsking = false;
  await it.until(() => it.text === 'half a line');
  assert.deepEqual(it.sent, []);
});

test('what waits comes out of the queue, and not past a picture in the box', async (t) => {
  const it = open(t);
  [it.text, it.queue] = ['half a line', 'one\ntwo'];
  assert.equal(await it.box.pull(), 'one\ntwo');
  assert.deepEqual([it.text, it.queue], ['half a line', '']);
  [it.text, it.queue] = ['look [Image #1]', 'three'];
  assert.equal(await it.box.pull(), null);
  assert.deepEqual([it.text, it.queue], ['look [Image #1]', 'three']);
});
