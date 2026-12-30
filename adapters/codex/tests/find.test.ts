import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { find } from '../find.ts';

test('where there is no npm Codex is installed by the program of its maker, which needs none', async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'codex-find-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const command = async () => (await find({ PATH: folder })).toDo?.command;
  assert.equal(await command(), 'curl -fsSL https://chatgpt.com/codex/install.sh | sh');
  writeFileSync(path.join(folder, 'npm'), '#!/bin/sh\n', { mode: 0o755 });
  assert.equal(await command(), 'npm install -g @openai/codex');
});
