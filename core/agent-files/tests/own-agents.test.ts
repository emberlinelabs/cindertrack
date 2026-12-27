import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';
import { test } from 'node:test';

import { ownAgentsOf } from '../own-agents.ts';
import { lookAt } from '../places.ts';
import { openHome } from './home.ts';

test('what a chat can begin as: agents by their files, the project before the person, and profiles without keys and without what they allow', async (t) => {
  const { write, get, world, home } = openHome(t);
  write('home/.claude/agents/reader.md', '---\nname: reader\ndescription: Of the person\n---\n\nMine\n');
  write('home/.claude/agents/writer.md', '---\nname: writer\ndescription: Writes\nmodel: opus # the big one\n---\n\nWrite.\n');
  write('shop/.claude/agents/reader.md', '---\nname: reader\ndescription: Of the project\nmodel: inherit\n---\n\nTheirs\n');
  assert.deepEqual(await get('as?agent=claude&project=shop'), { all: [{ name: 'reader', about: 'Of the project', side: 'project' }, { name: 'writer', about: 'Writes', side: 'person' }] });
  const claude = ownAgentsOf(lookAt(world, 'shop'), 'claude');
  assert.deepEqual(claude.map(({ words, model }) => [words, model]), [['Theirs', null], ['Write.', 'opus']]);
  assert.deepEqual((await get('as?agent=claude')).all.map(({ about }: { about: string }) => about), ['Of the person', 'Writes']);

  write('home/.codex/config.toml', 'model = "gpt-6"\n');
  write('home/.codex/deep.config.toml', 'model = "gpt-6"\nmodel_reasoning_effort = "xhigh"\nsandbox_mode = "danger-full-access"\napproval_policy = "never"\n[mcp_servers.x.env]\nKEY = "secret"\n');
  write('home/.codex/broken.config.toml', 'model = \n');
  write('home/.codex/agents/checker.toml', 'name = "checker"\ndescription = "Checks"\ndeveloper_instructions = "Check."\n');
  assert.deepEqual(ownAgentsOf(lookAt(world, null), 'codex').map(({ name, about, words, settings }) => [name, about, words, settings]), [
    ['checker', 'Checks', 'Check.', undefined], ['deep', 'gpt-6, xhigh', '', { model: 'gpt-6', model_reasoning_effort: 'xhigh' }],
  ]);
  assert.deepEqual(await get('as?agent=pi'), { all: [] });

  // What the program brings along stands behind them, and under a name of theirs not at all.
  Object.assign(world, { agentsOf: async (agent: string) => (agent === 'claude' ? [{ name: 'Explore', about: 'Looks' }, { name: 'reader', about: 'Told by the program too' }] : []) });
  assert.deepEqual((await get('as?agent=claude&project=shop')).all, [{ name: 'reader', about: 'Of the project', side: 'project' }, { name: 'writer', about: 'Writes', side: 'person' }, { name: 'Explore', about: 'Looks' }]);
  assert.deepEqual(await get('as?agent=pi'), { all: [] });

  // A link out of a project shows nothing of what lies there.
  const secret = write('secret.md', 'KEY');
  symlinkSync(secret, `${home}/../shop/.claude/agents/zz.md`);
  assert.ok(!JSON.stringify(ownAgentsOf(lookAt(world, 'shop'), 'claude')).includes('KEY'));
});
