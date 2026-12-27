import assert from 'node:assert/strict';
import fs from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';

import type { Script, Step } from '../../../adapters/testkit/scripted.ts';
import type { AgentEvent, Ask } from '../../../protocol/events.ts';
import { newId } from '../../../protocol/ids.ts';
import { picturesIn } from '../pictures.ts';
import { openWorld, until } from './world.ts';

const png = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.from('one')]);

test('pictures are found as agents write them, each once, under its own words or the heading above', () => {
  const text = [
    '![Quiet](quiet.png) and ![](/tmp/loud.webp "Loud")', '## Three *designs* ##', '![](a b (1).png)', '- ![x\\]y](<c d.png>) ![x](quiet.png)', '![](file:///tmp/e%20f.png)',
    '`![no](code.png)` \\![no](escaped.png) [no](link.png)', '```md', '![no](fenced.png)', '```', '![Third][three] ![three]', '', '[three]: ./three.svg', '![](https://example.com/x.png)',
  ].join('\n');
  assert.deepEqual(picturesIn([text, '![](later.png)', '# New\n![](last.png)']).map(({ path: where, caption }) => [where, caption]), [
    ['quiet.png', 'Quiet'], ['/tmp/loud.webp', undefined], ['a b (1).png', 'Three designs'], ['c d.png', 'x]y'], ['file:///tmp/e%20f.png', 'Three designs'],
    ['./three.svg', 'Third'], ['https://example.com/x.png', 'Three designs'], ['later.png', 'Three designs'], ['last.png', 'New'],
  ]);
  assert.deepEqual(picturesIn(['# ![Logo](logo.png) of us\n![](b.png)', '````\n```\n![no](x.png)\n````\n~~~\n![no](y.png)']).map((one) => [one.path, one.caption]), [['logo.png', 'Logo'], ['b.png', 'Logo of us']]);
});

test('a text made of nothing but beginnings is read all the same', () => {
  for (const piece of ['![', '![a](', '`', '``a', '# ', '[a]: ', '```\n', '![a](x (', '![a](data:image/png,', '![a](data:image/png,(', 'data:image/png,x']) assert.ok(Array.isArray(picturesIn([piece.repeat(20_000)])));
});

const began: AgentEvent = { type: 'turn-began', turnId: 't{n}' };
const over: AgentEvent = { type: 'turn-over', turnId: 't{n}', how: 'done' };
const person: Step = { step: 'person' };
const says = (text: string, itemId = 'w{n}'): AgentEvent => ({ type: 'words', itemId, who: 'agent', full: text });
const which = (more = {}): Ask => ({ kind: 'question', questions: [{ id: 'q', text: 'Which?', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], many: false, free: true }], ...more });
const asks = (ask: Ask, askId = 'ask{n}'): AgentEvent => ({ type: 'ask', askId, ask });
const answered: Step = { step: 'await', command: 'answer' };

async function world(t: TestContext, script: (work: string) => Script) {
  const its: Script = {};
  const w = await openWorld(t, its);
  Object.assign(its, script(w.work));
  await w.restart();
  const put = (name: string, data: Buffer | string = png) => {
    fs.mkdirSync(path.dirname(path.join(w.work, name)), { recursive: true });
    fs.writeFileSync(path.join(w.work, name), data);
  };
  const askOf = (chatId: string, place = 0) => until(`question ${place}`, () => w.of(chatId, 'ask')[place]).then(({ body }) => body.ask as Extract<Ask, { kind: 'question' | 'plan' }>);
  /** What a person sees of it: captions, and what lies where the path leads. */
  const seen = (ask: Extract<Ask, { kind: 'question' | 'plan' }>) => (ask.pictures ?? []).map(({ name, caption, path: where, bytes }) => [name, caption, bytes > 0 ? fs.readFileSync(where).equals(png) : where]);
  return { w, put, askOf, seen };
}

test('a question brings copies of all that was shown since the person last wrote, what the agent gave itself first', async (t) => {
  const { w, put, askOf, seen } = await world(t, (work) => {
    const given = (name: string) => ({ name, mime: 'image/png', path: path.join(work, name), bytes: 3 });
    const options = [{ id: 'a', label: 'A', picture: given('a.png') }, { id: 'b', label: 'B' }];
    return {
      one: [began, person, says('![Old](old.png)'), over],
      two: [
        began, person, says('# Designs\n![](a.png) ![Bee](sub/b.png) ![Gone](gone.png)', 'x{n}'), { ...says('![Of a helper](old.png)', 'h{n}'), parent: 'p' } as AgentEvent,
        says(`![](${pathToFileURL(path.join(work, 'c d.png'))}) ![Far](https://example.com/far.png)`), asks(which({ pictures: [given('b.png')], questions: [{ ...(which() as any).questions[0], options }] })), answered, over,
      ],
    };
  });
  for (const name of ['old.png', 'a.png', 'b.png', 'sub/b.png', 'c d.png']) put(name);
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  await w.send(chatId, 'two');
  const ask = await askOf(chatId);
  for (const name of fs.readdirSync(w.work)) fs.rmSync(path.join(w.work, name), { recursive: true });
  assert.deepEqual(seen(ask), [
    ['b.png', undefined, true], ['a.png', 'Designs', true], ['b.png', 'Bee', true], ['gone.png', 'Gone', ''], ['c d.png', 'Designs', true], ['https://example.com/far.png', 'Far', 'https://example.com/far.png'],
  ]);
  const folder = path.join(w.home, 'files', chatId);
  const its = ask.pictures!.filter(({ bytes }) => bytes > 0).map((one) => one.path);
  assert.ok(its.every((file) => path.dirname(file) === folder && fs.statSync(file).mode % 0o1000 === 0o600));
  assert.equal(ask.kind === 'question' && ask.questions[0]!.options[0]!.picture!.path, its[1], 'the one of the option is the same copy');
  assert.deepEqual(w.store.asks.listOpen()[0]!.ask, ask);
});

test('a picture written out in the words is kept as a file; one that is none is named without all of it', async (t) => {
  const drawing = `<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72">${'<path d="M40 28 L64 50" fill="#e53935" transform="rotate(45)"/>'.repeat(40)}</svg>`;
  const asAddress = (text: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
  const pixel = `data:image/png;base64,${png.toString('base64')}`;
  const { w, askOf } = await world(t, () => ({
    one: [began, person, says(`| Red | Blue |\n|---|---|\n| ![Red](${asAddress(drawing)}) | ![Blue](${pixel}) |\n![Bad](data:image/png;base64,${'aGk'.repeat(300)})\n![Page](data:text/html,x)`), asks(which()), answered, over],
  }));
  const { pictures = [] } = await askOf(await w.begin('one'));
  assert.deepEqual(pictures.map(({ name, caption, mime, bytes }) => [name, caption, mime, bytes]), [
    ['Red.svg', 'Red', 'image/svg+xml', drawing.length], ['Blue.png', 'Blue', 'image/png', png.length], ['data:image/png;base64', 'Bad', 'image/png', 0], ['data:text/html', 'Page', 'image/png', 0],
  ]);
  assert.equal(fs.readFileSync(pictures[0]!.path, 'utf8'), drawing);
  assert.ok(fs.readFileSync(pictures[1]!.path).equals(png));
});

test('a plan brings the pictures in it, and a question asked again brings the same copies', async (t) => {
  const { w, put, askOf, seen } = await world(t, () => ({
    work: [began, person, says('![](a.png)'), asks(which(), 'first'), answered, asks({ kind: 'plan', text: '# Plan\n![](b.png)' }, 'second'), answered, over],
  }));
  put('a.png');
  put('b.png', Buffer.concat([png, Buffer.from('b')]));
  const chatId = await w.begin('work');
  const first = await askOf(chatId);
  await w.act({ type: 'answer', chatId, askId: 'first', answer: { kind: 'replies', replies: { q: { options: ['a'] } } } });
  const second = await askOf(chatId, 1);
  assert.deepEqual([seen(first), seen(second)], [[['a.png', undefined, true]], [['a.png', undefined, true], ['b.png', 'Plan', false]]]);
  assert.equal(second.pictures![0]!.path, first.pictures![0]!.path);
  assert.equal(fs.readdirSync(path.join(w.home, 'files', chatId)).length, 2);
});

test('nothing but pictures, and nothing of keys and of our own, is copied', async (t) => {
  const names = ['key.png', 'link.png', 'own.png', 'pipe.png', 'folder.png', 'large.png', 'page.svg', 'good.svg', 'of-chat.png', 'ssh.png'];
  const { w, put, askOf } = await world(t, () => ({ work: [began, person, says(names.map((name) => `![](${name})`).join('\n')), asks(which()), answered, over] }));
  put('key.png', '-----BEGIN OPENSSH PRIVATE KEY-----');
  fs.writeFileSync(path.join(w.home, 'secret.png'), png);
  fs.symlinkSync(path.join(w.home, 'secret.png'), path.join(w.work, 'link.png'));
  fs.symlinkSync(path.join(w.home, 'cindertrack.db'), path.join(w.work, 'own.png'));
  fs.symlinkSync('/dev/zero', path.join(w.work, 'pipe.png'));
  const { HOME } = process.env;
  t.after(() => void (process.env.HOME = HOME));
  process.env.HOME = path.join(w.root, 'person');
  fs.mkdirSync(path.join(homedir(), '.ssh'), { recursive: true });
  fs.writeFileSync(path.join(homedir(), '.ssh/ssh.png'), png);
  fs.symlinkSync(path.join(homedir(), '.ssh/ssh.png'), path.join(w.work, 'ssh.png'));
  fs.mkdirSync(path.join(w.work, 'folder.png'));
  put('large.png');
  fs.truncateSync(path.join(w.work, 'large.png'), 20 * 1024 * 1024 + 1);
  put('page.svg', '<html><script>alert(1)</script></html>');
  put('good.svg', `<?xml version="1.0"?>\n${'<!-- -->'.repeat(400)}\n<svg xmlns="http://www.w3.org/2000/svg"/>`);
  const other = w.core.files.keep(newId(), { name: 'x.png', mime: 'image/png' }, png);
  fs.symlinkSync(other.path, path.join(w.work, 'of-chat.png'));
  const chatId = await w.begin('work');
  const { pictures } = await askOf(chatId);
  assert.deepEqual(pictures!.filter(({ bytes }) => bytes > 0).map(({ mime }) => mime), ['image/svg+xml', 'image/png']);
  assert.deepEqual(pictures!.filter(({ path: where }) => where === '').map(({ name }) => name), names.filter((name) => !['good.svg', 'of-chat.png'].includes(name)));
});

test('of more than thirty the last are shown', async (t) => {
  const { w, askOf } = await world(t, () => ({ work: [began, person, says(Array.from({ length: 40 }, (_, n) => `![](${n}.png)`).join('\n')), asks(which()), answered, over] }));
  const { pictures } = await askOf(await w.begin('work'));
  assert.deepEqual([pictures!.length, pictures![0]!.name, pictures!.at(-1)!.name], [30, '10.png', '39.png']);
});

test('the question of a goal brings what was shown as well', async (t) => {
  const { w, put } = await world(t, () => ({ work: [began, person, says('![Now](now.png)'), over] }));
  put('now.png');
  put('quiet.png');
  const chatId = await w.begin('work');
  await w.turns(chatId, 1);
  await w.core.goals.open({ chatId, title: 'Paint', wish: 'Paint' });
  const answer = await w.core.desk.call(chatId, 'goal_ask', { question: 'Which?', options: [{ label: 'Quiet', picture: 'quiet.png' }, 'None'] }, new AbortController().signal);
  assert.equal(answer!.ok, true, answer!.text);
  const { pictures } = w.core.goals.lines()[0]!.question!;
  assert.deepEqual(pictures!.map(({ name, caption, path: where }) => [name, caption, path.dirname(where)]), [['quiet.png', 'Quiet', w.core.files.folderOf(chatId)], ['now.png', 'Now', w.core.files.folderOf(chatId)]]);
});
