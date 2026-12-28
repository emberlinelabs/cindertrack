import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { Permission, StartInput } from '../../../protocol/commands.ts';
import { openHooks, type HookInput, type Standing } from '../antigravity/hooks.ts';
import { furnish, launchOf } from '../antigravity/launch.ts';
import { newFolder } from './help.ts';

const skip = process.platform === 'win32' ? 'the terminal is not shared there' : false;

/** Runs a command of the hooks as the program does. */
function run(command: string, input: object) {
  const child = spawn('sh', ['-c', command], { stdio: ['pipe', 'pipe', 'ignore'] });
  let said = '';
  child.stdout.on('data', (part) => (said += part));
  child.stdin.end(JSON.stringify(input));
  return { child, over: new Promise<[number | null, string]>((resolve) => child.on('close', (code) => resolve([code, said]))) };
}
async function door(t: TestContext, hear: (event: string, input: HookInput, gone: AbortSignal) => Promise<object> | object = () => ({})) {
  const folder = path.join(newFolder(), "it's here");
  furnish(folder, {}, null);
  const told: [Standing, number][] = [];
  const hooks = await openHooks(folder, { hear, stand: (standing, at) => void told.push([standing, at]) });
  t.after(() => hooks.close());
  return { folder, hooks, told, before: hooks.hooks.cindertrack.PreToolUse[0]!.hooks[0]!.command, stop: hooks.hooks.cindertrack.Stop[0]!.command };
}

test('a hook hands on what the program says, and gives back what the chat answers', { skip }, async (t) => {
  const { before, hooks, told } = await door(t, (event, input) => ({ decision: 'deny', reason: `${event} ${String(input.conversationId)}` }));
  assert.deepEqual(await run(before, { conversationId: 'crème' }).over, [0, '{"decision":"deny","reason":"PreToolUse crème"}']);
  const from = Date.now();
  // What the title says would stand over the window.
  assert.deepEqual(await run(hooks.title.command, { agent_state: 'idle' }).over, [0, '']);
  assert.deepEqual([told[0]![0], told[0]![1] >= from && told[0]![1] <= Date.now()], [{ agent_state: 'idle' }, true]);
});

test('about whatever nobody can be asked no tool runs, and the program goes on otherwise', { skip }, async (t) => {
  const { folder, hooks, before, stop } = await door(t, () => { throw new Error('a fault of ours'); });
  t.mock.method(console, 'error', () => {});
  const decisions = async () => { const [code, said] = await run(before, { conversationId: 'c' }).over; return [code, JSON.parse(said).decision]; };
  assert.deepEqual(await decisions(), [0, 'deny']);
  const place = path.join(folder, 'door.json');
  const right = readFileSync(place, 'utf8');
  writeFileSync(place, right.replace(/"token":"\w/, '"token":"-'));
  assert.deepEqual(await decisions(), [0, 'deny']);
  writeFileSync(place, right);
  hooks.close();
  assert.deepEqual([await decisions(), await run(stop, { conversationId: 'c' }).over], [[0, 'deny'], [0, '{}']]);
  writeFileSync(place, 'no json');
  assert.deepEqual(await decisions(), [0, 'deny']);
});

test('a question that the program gives up is withdrawn', { skip }, async (t) => {
  let isAsked = () => {};
  const asked = new Promise<void>((resolve) => (isAsked = resolve));
  let isGone = () => {};
  const over = new Promise<void>((resolve) => (isGone = resolve));
  const { before } = await door(t, (_, __, gone) => {
    gone.addEventListener('abort', isGone);
    isAsked();
    return new Promise(() => {});
  });
  // `exec`, so that the signal is for the program itself.
  const { child } = run(`exec ${before}`, { conversationId: 'c' });
  await asked;
  child.kill('SIGKILL');
  await over;
});

test('the program begins in the mode that was chosen, for this run alone, and finds our hooks and tools in a folder of ours', { skip }, () => {
  const [folder, other, ours] = [newFolder(), newFolder(), newFolder()];
  const start = { folder, moreFolders: [other], moreArgs: ['--sandbox'] } as unknown as StartInput;
  const wordsFor = (permission: Permission) => launchOf(start, { program: 'agy', store: ['--app_data_dir', 'antigravity'], session: 's', options: { model: 'm', effort: 'low', permission, fast: false }, folder: ours, title: { command: 't' }, editor: '/e', environment: {} }).words;
  const settingsIn = (words: string[]) => JSON.parse(words[words.indexOf('--settings') + 1]!);
  assert.deepEqual((['ask', 'free', 'edits', 'auto', 'plan'] as const).map((permission) => settingsIn(wordsFor(permission)).agentMode), ['', '', 'accept-edits', 'auto', 'plan']);
  const words = wordsFor('ask');
  assert.deepEqual(settingsIn(words), { agentMode: '', trustedWorkspaces: [folder, realpathSync(folder), realpathSync(other), realpathSync(ours)], title: { command: 't' }, editor: '/e' });
  assert.deepEqual([words.slice(0, 2), words.filter((_, at) => words[at - 1] === '--add-dir'), words.at(-1)], [['--app_data_dir', 'antigravity'], [realpathSync(other), realpathSync(ours)], '--sandbox']);
  furnish(ours, { its: 'hooks' }, { address: 'http://127.0.0.1:1/mcp', token: 'key', names: ['goal_look'] });
  const file = path.join(ours, '.agents/plugins/cindertrack/mcp_config.json');
  assert.deepEqual([statSync(file).mode & 0o777, JSON.parse(readFileSync(file, 'utf8')).mcpServers.cindertrack], [0o600, { url: 'http://127.0.0.1:1/mcp', headers: { Authorization: 'Bearer key' }, tools: { goal_look: { eager: true } } }]);
  assert.deepEqual(JSON.parse(readFileSync(path.join(ours, '.agents/hooks.json'), 'utf8')), { its: 'hooks' });
});
