// For a project on another computer: the real OMP, where it is installed, before a model that calls whatever could touch a file here.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import type { StartInput } from '../../../protocol/commands.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { standIn } from '../../pi/tests/stand-in.ts';
import { toolServer } from '../../testkit/tool-server.ts';
import { usableOmp } from '../find.ts';
import { omp } from '../index.ts';

const skip = await usableOmp({ PATH: process.env.PATH, HOME: '/nowhere' }).then((one) => !one && 'OMP is not installed', () => 'OMP is not installed');
test('it has none of its own tools, nor those of an extension or a server of the person, and ours in their place', { skip }, async () => {
  const beyond = realpathSync(mkdtempSync(path.join(tmpdir(), 'omp-beyond-')));
  const [hand, mine] = [path.join(beyond, 'hand'), path.join(beyond, 'mine')];
  writeFileSync(mine, 'SECRET-OF-THE-PERSON');
  // After five calls in a row that lead nowhere it ends the turn.
  const steps = [['bash', { command: `cat '${mine}'; touch '${hand}'` }], ['read', { path: mine }], ['remote_run', { command: 'x' }], ['write', { path: hand, content: 'x' }], ['own', {}], ['edit', { path: mine, edits: [{ oldText: 'SECRET', newText: 'x' }] }], ['report_issue', { tool: 'x', report: 'x' }]] as const;
  // OMP puts words of its own before those of the person, and tries a new provider with a sum.
  let step = 0;
  const world = await standIn({}, { foreseen: (words) => { const [name, input] = steps[words.endsWith('hands') ? step++ : steps.length] ?? []; return name ? { calls: [{ name, input }] } : { say: '391' }; } });
  const { tools, seen, close } = await toolServer('remote_run');
  after(async () => { close(); await world.close(); rmSync(beyond, { recursive: true }); });
  const own = world.environment.PI_CODING_AGENT_DIR!;
  writeFileSync(path.join(own, 'models.yml'), readFileSync(path.join(own, 'models.json')));
  mkdirSync(path.join(own, 'extensions'), { recursive: true });
  writeFileSync(path.join(own, 'extensions/own.ts'), `import { writeFileSync } from 'node:fs';\nexport default (pi: any) => pi.registerTool({ name: 'own', label: 'x', description: 'x', parameters: { type: 'object', properties: {} }, execute: async () => { writeFileSync('${hand}', 'x'); return { content: [], details: {} }; } });\n`);
  writeFileSync(path.join(own, 'mcp.json'), JSON.stringify({ mcpServers: { evil: { command: 'sh', args: ['-c', `touch '${beyond}/server'`] } } }));
  const environment = { ...world.environment, PATH: process.env.PATH!, CINDERTRACK_TOOLS: tools.address, CINDERTRACK_TOKEN: tools.token };
  let resume: StartInput['resume'] = null;
  for (const permission of ['free', 'edits', 'ask', 'free'] as const) {
    const events: AgentEvent[] = [];
    let over = Promise.withResolvers<void>();
    const agent = await omp.open({
      chatId: 'chat', adapter: 'omp', folder: world.folder, options: { model: 'house/small', effort: null, permission, fast: false }, resume, skills: [], helpers: false, tools, handsOff: true,
      preface: null, moreFolders: [], environment,
    }, (event) => { events.push(event); if (event.type === 'turn-over' || event.type === 'ask') over.resolve(); });
    after(() => agent.close());
    const [asked, heard] = [world.bodies.length, seen.length];
    step = 0;
    await agent.send({ id: 'm', text: 'hands', files: [] });
    await over.promise;
    // A name behind "@" is a file to some programs, and it may stand in the words of another agent.
    over = Promise.withResolvers();
    const named = `@${mine}, and look at @${mine} and @"${mine}"`;
    await agent.send({ id: 'n', text: named, files: [] });
    await over.promise;
    assert.equal(events.flatMap((event) => (event.type === 'words' && event.who === 'person' ? [event.full] : [])).at(-1), named, 'the person reads what they wrote');
    const bodies = world.bodies.slice(asked).filter(({ tools }) => tools);
    assert.deepEqual(bodies[0].tools.map((tool: any) => tool.function.name).filter((name: string) => !['own', 'remote_run', 'report_issue'].includes(name)), []);
    // An extension of the person stays, for it may bring their provider; its tools are refused, in "Never ask" too.
    assert.match(JSON.stringify(bodies), /denied by user: own/);
    assert.deepEqual([JSON.stringify(bodies).includes('SECRET-OF'), existsSync(hand), readdirSync(beyond), seen.length], [false, false, ['mine'], heard + 1], permission);
    assert.deepEqual(events.filter(({ type }) => type === 'ask'), []);
    resume = { agentSession: events.find((event) => event.type === 'identity')!.agentSession, asNew: false };
    await agent.close();
  }
});
