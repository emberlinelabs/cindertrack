import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { mostAttached } from '../../../protocol/events.ts';
import type { Outgoing } from '../../../protocol/commands.ts';
import { placesOf } from '../../../protocol/preset-names.ts';
import { replyTo, withReply } from '../../../protocol/reply.ts';
import type { Preset } from '../../../protocol/services.ts';
import { freshStore, options } from '../../store/tests/help.ts';
import { filesIn } from '../files.ts';
import { namedIn, presetsNamedOn } from '../named-presets.ts';
import { queueOn } from '../queue.ts';

const one = { adapter: 'claude', model: 'opus', effort: 'medium', permission: 'read' as const };
const presets: Preset[] = [
  { id: 'p1', name: 'Review Safe', note: 'Only reads', ...one, others: [{ ...one, adapter: 'pi', model: null, effort: null }] },
  { id: 'p2', name: 'Đọc kỹ', note: '', ...one },
  { id: 'p3', name: 'review-safe', note: 'The second of that name', ...one },
];
const namesIn = (text: string) => namedIn(text, presets).map(({ id }) => id);

test('a preset is named by "@" and the name a helper is given', () => {
  assert.deepEqual(namesIn('@review-safe look at this change'), ['p1']);
  assert.deepEqual(namesIn('Look at it (@Review-Safe), then @doc-ky.'), ['p1', 'p2']);
  assert.deepEqual(namesIn('First this,@doc-ky\n@review-safe: that'), ['p1', 'p2']);
});

test('typed by hand its own name does as well, with its spaces and marks, and the longest that fits is meant', () => {
  assert.deepEqual(namesIn('@Đọc kỹ this, @đọc-kỹ'), ['p2']);
  assert.deepEqual(namesIn('@Review Safe, "and" @"doc ky"'), ['p1', 'p2']);
  const more = [...presets, { id: 'p4', name: 'Review', note: '', ...one }, { id: 'p5', name: '審査 (C++)', note: '', ...one }];
  assert.deepEqual([namedIn('@review safe', more), namedIn('@review it', more), namedIn('@"審査 (C++)" and', more), namedIn('@審査', more)].map((all) => all.map(({ id }) => id)), [['p1'], ['p4'], ['p5'], []]);
});

test('the quotes around a name belong to what is shown as a tag, and one that is not closed yet does as well', () => {
  const marked = (text: string) => placesOf(text, [{ name: 'レビュー', slug: 'p1' }]).map(({ from, to }) => text.slice(from, to));
  assert.deepEqual([marked('Ask @"レビュー" to look'), marked('Ask @"レビュー to look'), marked('He said "@レビュー"')], [['@"レビュー"'], ['@"レビュー'], ['@レビュー']]);
});

test('a path, an address and a longer or shorter word name none', () => {
  for (const text of ['review-safe', '@review', '@review-safer', '@review-safe-2', '@review-safe/a.ts', '@review-safe.md', 'me@review-safe', 'src/@review-safe', '@“Review Safe”']) assert.deepEqual(namesIn(text), [], text);
});

test('what stands as code names none', () => {
  assert.deepEqual([namesIn('See `@review-safe`'), namesIn('```\n@review-safe\n```'), namesIn('`a` @review-safe')], [[], [], ['p1']]);
});

function world(t: TestContext) {
  const store = freshStore(t);
  const root = mkdtempSync(path.join(tmpdir(), 'cindertrack-named-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  store.chats.add({ id: 'cccccccccccc', projectId: 'p', title: 'c', adapter: 'scripted', options, folder: '/w', createdAt: 1 });
  const files = filesIn(root);
  const queue = queueOn({ store, now: () => 1, language: () => 'en', fill: presetsNamedOn({ store, files, presets: () => presets }) });
  const given = (message: Partial<Outgoing>) => {
    queue.send('cccccccccccc', { id: 'm', text: '', files: [], ...message });
    queue.advance('cccccccccccc');
    const { command } = store.outbox.toTell('cccccccccccc')[0]!;
    assert.ok(command.type === 'send');
    return command.message;
  };
  return { store, files, given };
}

test('the agent gets a file that says how the preset begins, and the words stay as they were written', (t) => {
  const { text, files } = world(t).given({ text: '@review-safe look at this change' });
  assert.deepEqual([text, files.map(({ name }) => name)], ['@review-safe look at this change', ['preset Review Safe.md']]);
  const told = readFileSync(files[0]!.path, 'utf8');
  for (const words of ['helper_start', 'name "review-safe"', '2 helpers', 'Only reads', '- claude, model opus, effort medium', '- pi']) assert.ok(told.includes(words), words);
});

test('taken back, changed and sent again it goes with the files of those its words name now, and all of the person\'s', (t) => {
  const { files, given } = world(t);
  const keep = (name: string, text: string, isCopy = false) => files.keep('cccccccccccc', { name, mime: 'text/markdown' }, Buffer.from(text), isCopy);
  const [before, theirs] = [keep('preset Review Safe.md', 'as it was', true), [keep('preset notes.md', 'mine'), ...Array.from({ length: mostAttached.files - 1 }, (_, at) => keep(`${at}.md`, 'mine'))]];
  const its = given({ text: 'Not that one: @doc-ky', files: [before, ...theirs] }).files;
  assert.deepEqual(its.map(({ name }) => name), [...theirs.map(({ name }) => name), 'preset Đọc kỹ.md']);
});

test('one that names none any more goes without the file', (t) => {
  const { files, given } = world(t);
  const before = files.keep('cccccccccccc', { name: 'preset Review Safe.md', mime: 'text/markdown' }, Buffer.from('as it was'), true);
  assert.deepEqual(given({ text: 'Do it yourself', files: [before] }).files, []);
});

test('neither what a reply answers nor words of the app name one', (t) => {
  assert.deepEqual(world(t).given({ text: withReply(replyTo('a', 'agent', 'I asked @review-safe.'), 'And?') }).files, []);
  assert.deepEqual(world(t).given({ text: '@review-safe has ended', from: 'app' }).files, []);
});

test('a helper is not told: it begins none itself', (t) => {
  const { store, given } = world(t);
  store.chats.add({ id: 'pppppppppppp', projectId: 'p', title: 'p', adapter: 'scripted', options, folder: '/w', createdAt: 1 });
  store.chats.change('cccccccccccc', { parentChatId: 'pppppppppppp' });
  assert.deepEqual(given({ text: '@review-safe' }).files, []);
});
