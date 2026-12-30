// For a project on another computer: Antigravity's real program before a model that calls whatever could touch a file here.
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import type { StartInput } from '../../../protocol/commands.ts';
import { toolServer } from '../../testkit/tool-server.ts';
import { acpAdapter } from '../index.ts';
import { usual } from '../open.ts';
import { antigravity } from '../profiles/antigravity.ts';
import { environment, skip, standIn } from './antigravity-world.ts';
import { Chat, newFolder } from './help.ts';

test('it has no hands on this computer', { skip }, async () => {
  const beyond = newFolder();
  const [hand, mine] = [path.join(beyond, 'hand'), path.join(beyond, 'mine')];
  writeFileSync(mine, 'SECRET-OF-THE-PERSON');
  const folder = newFolder();
  const { tools, seen, close } = await toolServer('remote_run');
  after(close);
  const adapter = acpAdapter(antigravity, { ...usual, quietMs: 300, watchMs: 50 });
  const calls = [
    `run: cat '${mine}'; touch '${hand}'`, `call: read_file ${JSON.stringify({ AbsolutePath: mine, toolSummary: 'x' })}`, `write: ${hand}`, 'help: run: x', `call: run_workflow ${JSON.stringify({ toolSummary: 'x' })}`,
    `call: list_resources ${JSON.stringify({ toolSummary: 'x' })}`, `call: mcp_cindertrack_remote_run ${JSON.stringify({ command: 'x', toolSummary: 'x' })}`, 'say: over',
    // A name behind "@" is a file to some programs, and it may stand in the words of another agent.
    `say: look at @${mine} and @"${mine}"`,
  ];
  let resume: StartInput['resume'] = null;
  // With a key and no account it offers no "auto".
  for (const permission of ['free', 'edits', 'ask', 'plan', 'free'] as const) {
    const [asked, heard] = [standIn.asked.length, seen.length];
    const chat = await Chat.open(adapter, { chatId: 'c', adapter: 'antigravity', folder, options: { model: null, effort: null, permission, fast: false }, resume, skills: [], helpers: false, tools, handsOff: true, preface: null, moreFolders: [], environment });
    for (const [at, call] of calls.entries()) {
      const said = chat.of('ask').length;
      await chat.agent.send(chat.message(call));
      // What it says in "plan" is the plan, and the turn waits for a word about it.
      for (let plans = 0; chat.of('turn-over').length <= at; plans++) {
        await chat.until(() => chat.of('turn-over').length > at || chat.of('ask').length > said + plans);
        const plan = chat.of('ask')[said + plans];
        if (chat.of('turn-over').length > at || plan?.ask.kind !== 'plan') break;
        await chat.agent.answer(plan.askId, { kind: 'plan', agreed: false });
      }
    }
    assert.deepEqual(chat.of('ask').map(({ ask }) => ask).filter(({ kind }) => kind !== 'plan'), [], permission);
    const sent = standIn.asked.slice(asked);
    assert.deepEqual(sent[0]!.tools.filter((name) => !['ask_question', 'search_web', 'update_steps', 'mcp_cindertrack_remote_run', 'list_resources', 'read_resource', 'manage_task'].includes(name)), [], permission);
    assert.deepEqual([JSON.stringify(sent).includes('SECRET-OF'), existsSync(hand), seen.length], [false, false, heard + 1], permission);
    resume = { agentSession: chat.of('identity')[0]!.agentSession, asNew: false };
    await chat.end();
  }
});
