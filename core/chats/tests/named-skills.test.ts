import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { Outgoing } from '../../../protocol/commands.ts';
import type { Preset } from '../../../protocol/services.ts';
import { fillShelf, shelfOf } from '../../skills/shelf.ts';
import { freshStore, options } from '../../store/tests/help.ts';
import { filesIn } from '../files.ts';
import { skillsNamedOn } from '../named-skills.ts';
import { queueOn } from '../queue.ts';

function world(t: TestContext, presets: Preset[] = []) {
  const store = freshStore(t);
  const root = mkdtempSync(path.join(tmpdir(), 'cindertrack-named-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = path.join(root, 'project');
  store.projects.add({ id: 'r', name: 'r', path: folder, missing: false });
  const shelf = shelfOf(path.join(root, 'home'));
  fillShelf(shelf);
  store.chats.add({ id: 'cccccccccccc', projectId: 'r', title: 'c', adapter: 'scripted', options, folder: '/w', createdAt: 1 });
  const files = filesIn(root);
  const queue = queueOn({ store, now: () => 1, language: () => 'en', fill: skillsNamedOn({ store, files, shelf, presets: () => presets }) });
  const given = (message: Partial<Outgoing>) => {
    queue.send('cccccccccccc', { id: 'm', text: '', files: [], ...message });
    queue.advance('cccccccccccc');
    const { command } = store.outbox.toTell('cccccccccccc')[0]!;
    assert.ok(command.type === 'send');
    return command.message;
  };
  return { store, folder, files, given };
}

test('a skill named by "@" goes with the message as a file with its words, whether it is on or not', (t) => {
  const { text, files } = world(t).given({ text: 'Fix it, @lean' });
  assert.deepEqual([text, files.map(({ name }) => name)], ['Fix it, @lean', ['skill lean.md']]);
  assert.match(readFileSync(files[0]!.path, 'utf8'), /# The smallest change that fully does it/);
});

test('the skill of the repository stands for ours, with the folder its other files lie in', (t) => {
  const { folder: project, given } = world(t);
  const folder = path.join(project, '.agents/skills/verify');
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, 'SKILL.md'), '---\nname: verify\n---\nOpen it and press everything.\n');
  const told = readFileSync(given({ text: '@try-it' }).files[0]!.path, 'utf8');
  assert.ok(told.includes('Open it and press everything.') && told.includes(folder), told);
});

test('a path, a word of the app and a preset of that name name no skill, and what was taken back leaves no file', (t) => {
  assert.deepEqual(world(t).given({ text: 'see @lean/notes.md, @land/ and @explain(1), `@lean`\n```\n@land\n```\n~~~\n@lean\n~~~\n``@lean``\nand me@land.dev\n```\n@explain, never closed' }).files, []);
  assert.deepEqual(world(t).given({ text: '@lean', from: 'app' }).files, []);
  assert.deepEqual(world(t, [{ id: 'p1', name: 'Lean', note: '', adapter: 'claude', model: null, effort: null, permission: 'read' }]).given({ text: '@lean' }).files, []);
  const { files, given } = world(t);
  const before = files.keep('cccccccccccc', { name: 'skill lean.md', mime: 'text/markdown' }, Buffer.from('as it was'), true);
  assert.deepEqual(given({ text: 'Do it yourself', files: [before] }).files, []);
});

test('a helper has no presets, so a preset of that name does not take the skill from its chat', (t) => {
  const { store, given } = world(t, [{ id: 'p1', name: 'Lean', note: '', adapter: 'claude', model: null, effort: null, permission: 'read' }]);
  store.chats.add({ id: 'pppppppppppp', projectId: 'r', title: 'p', adapter: 'scripted', options, folder: '/w', createdAt: 1 });
  store.chats.change('cccccccccccc', { parentChatId: 'pppppppppppp' });
  assert.deepEqual(given({ text: '@lean' }).files.map(({ name }) => name), ['skill lean.md']);
});
