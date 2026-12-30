import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const root = path.join(import.meta.dirname, '..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
const shown = [...read('web/chat/own-tools.ts').split('] as const')[0]!.matchAll(/'([a-z_]+)'/g)].map(([, name]) => name!);
/** Of the tools that are made in this code, by their name and what it is for, those no chat would show as ours. */
const unknownIn = (code: string) => [...code.matchAll(/name: '([a-z]+(?:_[a-z]+)?)',\s*(?:description|says)/g)].map(([, name]) => name!).filter((name) => !shown.includes(name));

test('every tool the core has is shown as one of ours in a chat, and none is that is gone; ct takes the names from the web', () => {
  // Those of `core/hands` stand in a chat as what they do, a command or a change, not as a tool of ours.
  const core = globSync('core/**/*.ts', { cwd: root }).filter((file) => !/[\\/]tests[\\/]|^core[\\/]hands[\\/]/.test(file)).map(read).join('\n');
  assert.deepEqual(unknownIn(core), []);
  assert.deepEqual(shown.filter((name) => !core.includes(`'${name}'`)), []);
});

test('this check sees a tool that was forgotten', () => {
  assert.deepEqual(unknownIn("tool({ name: 'page_dance', says: 'Dance' }); tool({\n  name: 'page_open',\n  description: 'Open' })"), ['page_dance']);
});
