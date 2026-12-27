import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { forget } from '../rules.ts';

test('a rule that is taken back takes along only itself, whatever stands between its brackets', async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'claude-rules-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, '.claude/settings.local.json');
  mkdirSync(path.dirname(file));
  const left = async (rule: string, ...allow: string[]) => {
    writeFileSync(file, JSON.stringify({ permissions: { allow } }));
    const found = await forget({ lasts: 'project', folder, rule } as Parameters<typeof forget>[0], {});
    return [found, JSON.parse(readFileSync(file, 'utf8')).permissions.allow];
  };
  assert.deepEqual(await left('Bash(ls), Read(a, b)', 'Bash(ls)', 'Read(a, b)', 'Edit'), [true, ['Edit']]);
  assert.deepEqual(await left('Bash(git add x, Read, y)', 'Bash(git add x, Read, y)', 'Read'), [true, ['Read']]);
  assert.deepEqual(await left('Bash(git add x, Read, y), Edit', 'Read', 'Edit'), [true, ['Read']], 'one that is gone already');
  assert.deepEqual(await left('Bash(git add x, Read, y)', 'Read'), [false, ['Read']]);
});
