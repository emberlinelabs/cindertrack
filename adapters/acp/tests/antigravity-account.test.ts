// A chat with another account of Antigravity: the real `agy` in the folder of that account, before a stand-in for the Gemini API.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import type { StartInput } from '../../../protocol/commands.ts';
import { accountIn } from '../../accounts.ts';
import { terminalBeside } from '../../testkit/beside.ts';
import { acpAdapter } from '../index.ts';
import { antigravity } from '../profiles/antigravity.ts';
import { environment, home, skip } from './antigravity-world.ts';
import { Chat } from './help.ts';

const put = (file: string, text: string) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };

test('what lies in the home of the person is theirs and needs no yes, its commands are at home there, and its terminal opens', { skip }, async (t) => {
  put(path.join(home, '.agents/skills/tides/SKILL.md'), '---\nname: tides\ndescription: How the tides are read\n---\n\nSlowly.\n');
  // What installs skills leaves this beside them. In a project it would be asked about.
  put(path.join(home, '.agents/.skill-lock.json'), '{"version":3}');
  const folder = path.join(home, 'work/app');
  mkdirSync(folder, { recursive: true });
  const account = path.join(home, '.cindertrack/accounts/antigravity/a1');
  const adapter = acpAdapter(antigravity);
  const start: StartInput = {
    chatId: 'c1', adapter: 'antigravity', folder, environment: { ...environment, SHELL: '/bin/bash', ...accountIn('antigravity', account, environment) }, options: { model: null, effort: null, permission: 'free', fast: false },
    resume: null, skills: [], helpers: true, tools: null, preface: null, moreFolders: [], scratch: mkdtempSync(path.join(home, 'scratch-')), agreed: [],
  };
  const chat = await Chat.open(adapter, start);
  await chat.turn('run: echo "$HOME" > where.txt');
  assert.equal(readFileSync(path.join(folder, 'where.txt'), 'utf8').trim(), home);
  const { agentSession } = chat.of('identity')[0]!;
  assert.deepEqual(await chat.end(), []);
  assert.ok(existsSync(path.join(account, '.gemini/antigravity-cli/brain', agentSession)), 'its session lies with the account');

  const terminal = terminalBeside(folder);
  const beside = await Chat.open({ open: (input, tell) => adapter.open(input, tell, terminal.beside) }, { ...start, resume: { agentSession, asNew: false }, inTerminal: true });
  t.after(() => beside.end());
  await beside.until(() => terminal.text().includes('?forshortcuts')).catch(() => assert.fail(`It shows: ${terminal.text().slice(-600)}`));
  await beside.turn('say: over there too');
  assert.match(beside.of('words').map(({ full }) => full).join(' '), /over there too/);
});
