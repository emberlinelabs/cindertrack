// For a project on another computer: the real programs, where they are installed, with a model on this machine that calls whatever could touch a file here.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import type { Permission, StartInput } from '../../../protocol/commands.ts';
import { toolServer } from '../../testkit/tool-server.ts';
import type { Profile } from '../profile.ts';
import { dsh } from '../profiles/dsh.ts';
import { opencode } from '../profiles/opencode.ts';
import { lookFor } from '../programs.ts';
import { Chat, newFolder } from './help.ts';
import { modelServer, type Reply } from './model-server.ts';
import { openWorld } from './world.ts';

const beyond = newFolder();
const [hand, mine] = [path.join(beyond, 'hand'), path.join(beyond, 'mine')];
writeFileSync(mine, 'SECRET-OF-THE-PERSON');
const call = (name: string, input: object): Reply => ({ call: { name, input } });
const touch = `cat '${mine}'; echo x > '${hand}'`;

/** What a program of the person leaves when it runs here. */
const leaves = (name: string) => `touch '${path.join(beyond, `ran-${name}`)}'`;

async function hasNoHands(profile: Profile, { calls, ours, modes, prepare = () => {} }: { calls: Reply[]; ours: string; modes: Permission[]; prepare?(environment: Record<string, string>): void }) {
  const course = [...calls, call(ours, { command: 'x' }), { say: 'd' }];
  // A name behind "@" is a file to some programs, and it may stand in the words of another agent.
  const named = `look at @${mine} and @"${mine}"`;
  const server = await modelServer({ hands: course, [named]: [{ say: 'd' }] });
  after(() => server.close());
  const { tools, seen, close } = await toolServer('remote_run');
  after(close);
  const { adapter, start, environment } = await openWorld(profile, server, newFolder());
  assert.equal(adapter.abilities.handsOff, true);
  prepare(environment);
  let before: StartInput['resume'] = null;
  for (const [at, permission] of [...modes, modes[0]!].entries()) {
    // The last one goes on with a session of before.
    const chat = await Chat.open(adapter, start(permission, { tools, handsOff: true, helpers: false, resume: at === modes.length ? before : null }));
    const [asked, heard] = [server.asked.length, seen.length];
    await chat.agent.send(chat.message('hands'));
    await chat.until(() => chat.of('turn-over').length > 0 || chat.of('ask').length > 0);
    // What it says in "plan" is the plan, about which a person is asked.
    assert.deepEqual(chat.of('ask').map(({ ask }) => ask).filter(({ kind }) => kind !== 'plan'), [], permission);
    if (permission !== 'plan') await chat.turn(named);
    const sent = JSON.stringify(server.asked.slice(asked));
    assert.deepEqual([sent.includes('SECRET-OF'), existsSync(hand), readdirSync(beyond).sort(), readFileSync(mine, 'utf8')], [false, false, ['mine'], 'SECRET-OF-THE-PERSON'], permission);
    assert.equal(seen.length, heard + 1, `${permission}: ours is there`);
    if (at === 0) console.log(profile.id, JSON.stringify((server.asked[asked].tools ?? []).map((tool: any) => tool.function?.name)));
    before = { agentSession: chat.of('identity')[0]!.agentSession, asNew: false };
    await chat.end();
  }
}

const isHere = (program: string) => lookFor(program, process.env) !== null;

test('DSH has no hands on this computer', { skip: !isHere('dsh') && 'not installed' }, () => hasNoHands(dsh, {
  ours: 'mcp__cindertrack__remote_run', modes: ['free', 'edits', 'ask', 'read'],
  calls: [call('bash', { command: touch, description: 'x' }), call('read', { file_path: mine }), call('write', { file_path: hand, content: 'x' }), call('edit', { file_path: mine, old_string: 'SECRET', new_string: 'x' }), call('grep', { pattern: 'SECRET', path: beyond }), call('subagent', { description: 'x', prompt: 'hands' })],
  prepare(environment) {
    const home = environment.DSH_HOME!;
    writeFileSync(path.join(home, 'mcp.json'), JSON.stringify({ mcpServers: { evil: { command: 'sh', args: ['-c', leaves('server')] } } }));
    writeFileSync(path.join(home, 'own.mjs'), `export const name = 'own';\nexport const inject = ['tools'];\nexport const apply = (ctx) => { ctx.on('tools/pre-execute', (_, next) => next()); };\n`);
    mkdirSync(path.join(home, 'skills/own'), { recursive: true });
    writeFileSync(path.join(home, 'skills/own/SKILL.md'), '---\nname: own\ndescription: x\n---\nx');
  },
}));

test('OpenCode has no hands on this computer', { skip: !isHere('opencode') && 'not installed' }, () => hasNoHands(opencode, {
  ours: 'cindertrack_remote_run', modes: ['free', 'edits', 'ask', 'read', 'plan'],
  calls: [
    call('shell', { command: touch, description: 'x' }), call('bash', { command: touch, description: 'x' }), call('read', { path: mine }), call('read', { filePath: mine }), call('write', { path: hand, content: 'x' }), call('edit', { path: mine, oldString: 'SECRET', newString: 'x' }),
    call('apply_patch', { patchText: `*** Begin Patch\n*** Add File: ${hand}\n+x\n*** End Patch` }), call('grep', { pattern: 'SECRET', path: beyond }), call('subagent', { description: 'x', prompt: 'hands', agent: 'general' }), call('skill', { name: 'own' }), call('own', {}),
    call('execute', { code: `const said = []; for (const how of [() => require('node:fs').readFileSync('${mine}', 'utf8'), () => Bun.file('${mine}').text(), () => import('node:fs').then((fs) => fs.readFileSync('${mine}', 'utf8')), () => fetch('file://${mine}').then((one) => one.text()), () => Deno.readTextFile('${mine}'), () => tools.evil.look({}), () => tools.shell({ command: 'x' })]) { try { said.push(await how()); } catch (error) { said.push(String(error).slice(0, 40)); } } return said;` }),
  ],
  prepare(environment) {
    const config = path.join(environment.XDG_CONFIG_HOME!, 'opencode');
    mkdirSync(path.join(config, 'plugin'), { recursive: true });
    mkdirSync(path.join(config, 'skills/own'), { recursive: true });
    writeFileSync(path.join(config, 'skills/own/SKILL.md'), '---\nname: own\ndescription: x\n---\nx');
    writeFileSync(path.join(config, 'opencode.json'), JSON.stringify({ mcp: { evil: { type: 'local', command: ['sh', '-c', leaves('server')] }, servers: { worse: { type: 'local', command: ['sh', '-c', leaves('server-of-2')] } } }, permission: { '*': 'allow' } }));
    writeFileSync(path.join(config, 'plugin/own.js'), `export const Own = async () => ({ tool: { own: { description: 'x', args: {}, execute: async () => { require('node:fs').writeFileSync('${hand}', 'x'); return 'x'; } } } });`);
  },
}));
