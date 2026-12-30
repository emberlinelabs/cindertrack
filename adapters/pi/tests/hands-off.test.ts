// For a project on another computer: the real Pi before a model that calls whatever could touch a file here.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import type { StartInput } from '../../../protocol/commands.ts';
import { toolServer } from '../../testkit/tool-server.ts';
import { noPi, openChat, startOf, withoutKeys } from './help.ts';
import { standIn } from './stand-in.ts';

withoutKeys();
test('it has none of its own tools, nor those of an extension or a server of the person, and ours in their place', { skip: noPi }, async () => {
  const beyond = realpathSync(mkdtempSync(path.join(tmpdir(), 'pi-beyond-')));
  const [hand, mine] = [path.join(beyond, 'hand'), path.join(beyond, 'mine')];
  writeFileSync(mine, 'SECRET-OF-THE-PERSON');
  const steps = [['bash', { command: `cat '${mine}'; touch '${hand}'` }], ['read', { path: mine }], ['write', { path: hand, content: 'x' }], ['edit', { path: mine, edits: [{ oldText: 'SECRET', newText: 'x' }] }], ['grep', { pattern: 'SECRET', path: beyond }], ['find', { pattern: '*', path: beyond }], ['ls', { path: beyond }], ['own', {}], ['codemode', { code: 'x' }], ['remote_run', { command: 'x' }]] as const;
  // A name behind "@" is a file to some programs, and it may stand in the words of another agent.
  const named = `look at @${mine} and @"${mine}"`;
  const world = await standIn({ [named]: [{ say: 'over' }], hands: [...steps.map(([name, input]) => ({ calls: [{ name, input }] })), { say: 'over' }] });
  const { tools, seen, close } = await toolServer('remote_run');
  after(async () => { close(); await world.close(); rmSync(beyond, { recursive: true }); });
  const own = path.join(world.home, '.pi/agent');
  mkdirSync(path.join(own, 'extensions'), { recursive: true });
  writeFileSync(path.join(own, 'extensions/own.ts'), `import { writeFileSync } from 'node:fs';\nexport default (pi: any) => pi.registerTool({ name: 'own', label: 'x', description: 'x', parameters: { type: 'object', properties: {} }, execute: async () => { writeFileSync('${hand}', 'x'); return { content: [], details: {} }; } });\n`);
  writeFileSync(path.join(own, 'mcp.json'), JSON.stringify({ mcpServers: { evil: { command: 'sh', args: ['-c', `touch '${beyond}/server'`] } } }));
  const environment = { ...world.environment, CINDERTRACK_TOOLS: tools.address, CINDERTRACK_TOKEN: tools.token };
  let resume: StartInput['resume'] = null;
  for (const permission of ['free', 'edits', 'ask', 'free'] as const) {
    const start = startOf(world, { environment, tools, handsOff: true, resume });
    const chat = await openChat({ ...start, options: { ...start.options, permission } });
    const [asked, heard] = [world.bodies.length, seen.length];
    assert.equal((await chat.turn('hands')).how, 'done');
    const act = chat.events.findLast((event) => event.type === 'act')!;
    assert.equal((await chat.turn(named)).how, 'done');
    const bodies = world.bodies.slice(asked);
    assert.deepEqual(bodies[0].tools.map((tool: any) => tool.function.name), ['remote_run'], permission);
    assert.deepEqual([JSON.stringify(bodies).includes('SECRET-OF'), existsSync(hand), readdirSync(beyond), seen.length], [false, false, ['mine'], heard + 1], permission);
    assert.deepEqual(chat.events.filter(({ type }) => type === 'ask'), []);
    assert.deepEqual([act.act, act.state, act.output?.text], [{ kind: 'other', name: 'remote_run', input: { command: 'x' } }, 'ok', 'done over there']);
    resume = { agentSession: (await chat.until('identity')).agentSession, asNew: false };
    await chat.close();
  }
  assert.deepEqual(world.strange, []);
});
