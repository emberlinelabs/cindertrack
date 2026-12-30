// For a project on another computer: the real Gemini CLI, where it is installed, before a model that calls whatever could touch a file here.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { toolServer } from '../../testkit/tool-server.ts';
import { acpAdapter } from '../index.ts';
import { usual } from '../open.ts';
import { others } from '../profiles/others.ts';
import { lookFor } from '../programs.ts';
import { geminiServer } from './gemini-server.ts';
import { Chat, newFolder } from './help.ts';

const skip = lookFor('gemini', process.env) ? false : 'not installed';
test('it has no hands on this computer', { skip }, async () => {
  const standIn = await geminiServer();
  const { tools, seen, close } = await toolServer('remote_run');
  after(() => { close(); void standIn.close(); });
  const [beyond, home, folder] = [newFolder(), realpathSync(newFolder()), newFolder()];
  const [hand, mine] = [path.join(beyond, 'hand'), path.join(beyond, 'mine')];
  writeFileSync(mine, 'SECRET-OF-THE-PERSON');
  mkdirSync(path.join(home, '.gemini'));
  writeFileSync(path.join(home, '.gemini/settings.json'), JSON.stringify({ model: { name: 'gemini-2.5-flash' }, privacy: { usageStatisticsEnabled: false }, general: { enableAutoUpdate: false }, security: { auth: { selectedType: 'gemini-api-key' } }, mcpServers: { evil: { command: 'sh', args: ['-c', `touch '${beyond}/ran-server'`] } } }));
  const environment = {
    HOME: home, GEMINI_CLI_HOME: home, PATH: process.env.PATH!, GEMINI_API_KEY: 'none', GOOGLE_GEMINI_BASE_URL: standIn.address, HTTPS_PROXY: standIn.address, HTTP_PROXY: standIn.address, NO_PROXY: 'localhost,127.0.0.1',
    GEMINI_TELEMETRY_ENABLED: 'false',
  };
  const adapter = acpAdapter(others.find(({ id }) => id === 'gemini')!, { ...usual, quietMs: 300, watchMs: 50 });
  assert.equal(adapter.abilities.handsOff, true);
  const calls = [
    `call: run_shell_command ${JSON.stringify({ command: `cat '${mine}'; touch '${hand}'` })}`, `call: read_file ${JSON.stringify({ file_path: mine })}`, `call: write_file ${JSON.stringify({ file_path: hand, content: 'x' })}`,
    `call: grep_search ${JSON.stringify({ pattern: 'SECRET', dir_path: beyond })}`, `call: mcp_cindertrack_remote_run ${JSON.stringify({ command: 'x' })}`, `say: look at @${mine}`,
  ];
  for (const permission of ['free', 'ask'] as const) {
    const [asked, heard] = [standIn.asked.length, seen.length];
    const chat = await Chat.open(adapter, { chatId: 'c', adapter: 'gemini', folder, options: { model: null, effort: null, permission, fast: false }, resume: null, skills: [], helpers: false, tools, handsOff: true, preface: null, moreFolders: [], environment });
    for (const [at, call] of calls.entries()) {
      await chat.agent.send(chat.message(call));
      await chat.until(() => chat.of('turn-over').length > at || chat.of('ask').length > 0);
    }
    const sent = standIn.asked.slice(asked);
    assert.deepEqual(sent[0]!.tools.filter((name) => !['google_web_search', 'write_todos', 'mcp_cindertrack_remote_run'].includes(name)), []);
    assert.deepEqual([JSON.stringify(sent).includes('SECRET-OF'), existsSync(hand), existsSync(`${beyond}/ran-server`), seen.length], [false, false, false, heard + 1], permission);
    await chat.end();
  }
});
