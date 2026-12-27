import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { HookLine, Hooks } from '../../../protocol/hooks.ts';
import { openHome } from './home.ts';

const file = 'home/.gemini/config/hooks.json';

test('Antigravity\'s hooks stand under names: they are shown, switched, written and taken away there', async (t) => {
  const { write, read, get, post } = openHome(t);
  const now = () => JSON.parse(read(file));
  write(file, JSON.stringify({
    lint: { PostToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: './lint.sh', timeout: 10 }] }] },
    gate: { enabled: false, PreToolUse: [{ matcher: 'run_command', hooks: [{ command: './check.sh' }] }] },
    reminder: { PreInvocation: [{ type: 'command', command: './remind.sh' }, { type: 'command', command: './again.sh' }] },
  }));
  const lines = async () => ((await get('hooks')) as Hooks).hooks.filter(({ agent }) => agent === 'antigravity');
  const by = async (line: string): Promise<HookLine> => (await lines()).find((one) => one.line === line)!;
  assert.deepEqual((await lines()).map(({ event, matcher, line, timeout, spot }) => [event, matcher, line, timeout, spot !== null]), [
    ['PostToolUse', 'run_command', './lint.sh', 10, true], ['PreToolUse', 'run_command', './check.sh', null, false], ['PreInvocation', '', './remind.sh', null, true], ['PreInvocation', '', './again.sh', null, true],
  ]);

  const turn = async (line: string, on: boolean) => { const { spot, id, version } = await by(line); return post('hooks/turn', { project: null, spot, id, version, on }); };
  await turn('./check.sh', true);
  assert.equal('enabled' in now().gate, false);
  await turn('./remind.sh', false);
  assert.deepEqual(now().reminder, { PreInvocation: [{ type: 'command', command: './again.sh' }] });
  assert.equal((await by('./remind.sh')).spot, null);
  await turn('./remind.sh', true);
  assert.deepEqual(now().reminder.PreInvocation.map(({ command }: { command: string }) => command), ['./again.sh', './remind.sh']);

  const wish = (more: object) => post('hooks', { project: null, agent: 'antigravity', side: 'person', spot: null, version: null, ...more });
  await wish({ hook: { event: 'Stop', matcher: '', command: './bye.sh', timeout: null } });
  await wish({ hook: { event: 'PreToolUse', matcher: 'read_file', command: './see.sh', timeout: 5 } });
  assert.deepEqual([now()['Stop-1'], now()['PreToolUse-1']], [{ Stop: [{ type: 'command', command: './bye.sh' }] }, { PreToolUse: [{ matcher: 'read_file', hooks: [{ type: 'command', command: './see.sh', timeout: 5 }] }] }]);
  const bye = await by('./bye.sh');
  await wish({ spot: bye.spot, version: bye.version, hook: { event: 'Stop', matcher: '', command: './later.sh', timeout: 3 } });
  assert.deepEqual(now()['Stop-1'], { Stop: [{ type: 'command', command: './later.sh', timeout: 3 }] });
  const later = await by('./later.sh');
  await wish({ spot: later.spot, version: later.version, hook: null });
  assert.equal('Stop-1' in now(), false, 'nothing is left of the name');

  write(file, '{ "lint": ');
  assert.equal(((await get('hooks')) as Hooks).troubles.filter(({ agent }) => agent === 'antigravity').length, 1);
});
