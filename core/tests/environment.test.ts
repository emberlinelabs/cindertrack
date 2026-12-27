import assert from 'node:assert/strict';
import { symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { reservedWord } from '../../adapters/reserved.ts';
import { EnvironmentFileSchema, EnvironmentSchema } from '../../protocol/more-settings.ts';
import { environmentRoutes, environmentsOn, type Environments } from '../environment.ts';
import { runCheck } from '../goals/check-run.ts';
import { openHouse } from './house.ts';

async function world(t: TestContext) {
  let environments!: Environments;
  const looked: string[] = [];
  const house = await openHouse({
    more: (store) => {
      environments = environmentsOn(store, () => ({ FROM_SHELL: 'shell', NAME: 'shell' }));
      return { routes: environmentRoutes({ store, environments, news: () => {}, lookAgain: (id) => looked.push(id) }) };
    },
  });
  t.after(() => house.close());
  const { token } = await house.pair();
  return {
    house, environments, looked,
    get: (where: string) => house.ask(`/api/settings/environment${where}`, { token }),
    post: (body: unknown, where = '') => house.ask(`/api/settings/environment${where}`, { method: 'POST', token, body }),
  };
}

test('what is set for an agent goes over the shell, and what is set for a project over both; no value comes back', async (t) => {
  const { environments, looked, get, post } = await world(t);
  const answer = await post({ agent: 'claude', set: { NAME: 'agent-value-1', ONLY: 'of-the-agent' }, args: ['--add-dir', '/more'] });
  assert.deepEqual(EnvironmentSchema.parse(answer.body), {
    names: [{ name: 'NAME', shown: '••••••-1', pays: false }, { name: 'ONLY', shown: '••••••nt', pays: false }], args: ['--add-dir', '/more'], files: [], living: 0,
  });
  await post({ project: 'p', set: { NAME: 'project-value', ANTHROPIC_API_KEY: 'x' } });
  assert.deepEqual(environments.of({ agent: 'claude', project: 'p' }), { FROM_SHELL: 'shell', NAME: 'project-value', ONLY: 'of-the-agent', ANTHROPIC_API_KEY: 'x' });
  assert.deepEqual(environments.of({ agent: 'claude' }).NAME, 'agent-value-1');
  assert.deepEqual(environments.of({ agent: 'codex' }), { FROM_SHELL: 'shell', NAME: 'shell' });
  assert.deepEqual([environments.argsOf('claude'), environments.argsOf('codex'), looked], [['--add-dir', '/more'], [], ['claude']]);

  const said = JSON.stringify([(await get('?agent=claude')).body, (await get('?project=p')).body]);
  assert.doesNotMatch(said, /value|of-the/);
  assert.match(said, /"name":"ANTHROPIC_API_KEY","shown":"••••••","pays":true/);
  await post({ project: 'p', remove: ['NAME', 'ANTHROPIC_API_KEY'] });
  assert.equal(environments.of({ project: 'p' }).NAME, 'shell');
});

test('what the core needs itself cannot be set, and it says so', async (t) => {
  const { post, get } = await world(t);
  for (const name of ['PATH', 'HOME', 'CINDERTRACK_TOKEN', 'CLAUDE_CODE_TMPDIR']) {
    const { status, body } = await post({ project: 'p', set: { [name]: 'x' } });
    assert.deepEqual([status, body.error.text], [400, `CinderTrack needs "${name}" itself. It cannot be set here.`]);
  }
  assert.equal((await post({ project: 'p', set: { CINDERTRACK_CLAUDE_USE_KEY: '1' } })).status, 400);
  assert.equal((await post({ agent: 'claude', set: { CINDERTRACK_CLAUDE_USE_KEY: '1' } })).status, 200);
  for (const [sent, said] of [
    [{ agent: 'claude', args: ['--model=opus'] }, /decides about "--model" itself/],
    [{ agent: 'claude', args: ['--api-key', 'sk-ant-0123456789abcdef'] }, /looks like a secret/],
    [{ agent: 'claude', args: ['--x', 'a\nb'] }, /one line/],
    [{ project: 'p', args: ['--x'] }, /Only an agent/],
    [{ project: 'p', set: { '1A': 'x' } }, /does not begin with a digit/],
    [{}, /Name a project or an agent/],
  ] as const) {
    const { status, body } = await post(sent);
    assert.equal(status, 400);
    assert.match(body.error.text, said);
    assert.doesNotMatch(body.error.text, /0123456789/);
  }
  assert.equal((await post({ project: 'none', set: {} })).status, 404);
  assert.deepEqual((await get('?project=p')).body.names, [], 'nothing of a refused wish was kept');
});

test('words before `app-server` can only be settings of Codex', () => {
  assert.equal(reservedWord('codex', ['-c', 'a=1', '--profile', 'work']), null);
  assert.equal(reservedWord('codex', ['exec']), 'exec');
  assert.equal(reservedWord('codex', ['-c', 'a=1', 'exec']), 'exec');
  assert.equal(reservedWord('codex', ['-c', '--sandbox']), '--sandbox');
  assert.equal(reservedWord('own', ['--anything', 'goes']), null);
  assert.equal(reservedWord('own', ['--yolo']), '--yolo');
});

test('a .env is looked into before anything comes, and only what was chosen comes', async (t) => {
  const { house, environments, get, post } = await world(t);
  const put = (name: string, text: string) => writeFileSync(path.join(house.folder, name), text);
  put('.env', '# note\nexport KEY="very secret thing"\nSAME=1\nOTHER=new-one\nPATH=/evil\nOPENAI_API_KEY=k\n');
  put('.env.example', 'KEY=');
  put('.env.local', 'A=1');
  symlinkSync('/etc/hosts', path.join(house.folder, '.env.link'));
  await post({ project: 'p', set: { SAME: '1', OTHER: 'old-one' } });
  assert.deepEqual((await get('?project=p')).body.files, ['.env', '.env.local']);

  const looked = await get('/file?project=p&file=.env');
  const { rows } = EnvironmentFileSchema.parse(looked.body);
  assert.deepEqual(rows.map(({ name, state, pays }) => [name, state, pays]), [['KEY', 'new', false], ['OPENAI_API_KEY', 'new', true], ['OTHER', 'other', false], ['PATH', 'refused', false], ['SAME', 'same', false]]);
  assert.doesNotMatch(JSON.stringify(looked.body), /secret thing|new-one|evil/);
  assert.deepEqual(Object.keys(environments.ofProject('p')), ['SAME', 'OTHER'], 'nothing came yet');

  await post({ project: 'p', file: '.env', take: ['KEY'] }, '/file');
  assert.deepEqual(environments.ofProject('p'), { SAME: '1', OTHER: 'old-one', KEY: 'very secret thing' });
  for (const file of ['.env.link', '.env.example', '../x/.env', '.env.none']) assert.equal((await get(`/file?project=p&file=${encodeURIComponent(file)}`)).status, 404);
});

test('a check has the environment of its project, and what it prints of a secret is not kept', async () => {
  const environment = { ...process.env, API_TOKEN: 'abc-123-secret', MODE: 'production', PORT: '45678' };
  const { tail, answer, exitCode } = await runCheck('echo "$API_TOKEN $MODE $PORT"', { folder: '/', environment, answer: 1000 });
  assert.deepEqual([exitCode, tail, answer], [0, '•••••• production 45678\n', '•••••• production 45678\n']);
});
