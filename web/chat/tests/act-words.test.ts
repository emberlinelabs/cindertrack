import { expect, test } from 'vitest';
import type { Act } from '../../../protocol/events.ts';
import { codeOf, gistOf, sentenceOf, sumOf } from '../act-words.ts';
import { writer } from './rows.ts';

test('every kind of act says in words what was done', () => {
  const it = writer();
  const change = (how: 'new' | 'edit' | 'delete', ...paths: string[]) => ({ kind: 'change', files: paths.map((path) => ({ path, how })) }) as const;
  const said = [
    it.does({ kind: 'run', command: 'npm test\nnpm run build' }),
    it.does({ kind: 'read', path: '/p/src/a.ts' }, 'running'),
    it.does({ kind: 'read', path: '/p/src/a.ts' }, 'failed'),
    it.does({ kind: 'read', path: '/p/src/a.ts' }, 'lost'),
    it.does({ kind: 'read', path: '/p/src/a.ts' }, 'refused'),
    it.does({ kind: 'run', command: '' }, 'running'),
    it.does(change('edit', 'src/a.ts', 'b.ts', 'c.ts')),
    it.does(change('new', 'src/a.ts')),
    it.does(change('new', 'src/a.ts'), 'failed'),
    it.does(change('delete', 'src/a.ts')),
    it.does({ kind: 'search', query: 'useKept', where: 'src' }),
    it.does({ kind: 'fetch', address: 'https://www.a.dev/docs/x/?q=1' }),
    it.does({ kind: 'plan', steps: [{ text: 'a', state: 'done' }, { text: 'b', state: 'open' }] }),
    it.does({ kind: 'other', name: 'mcp__figma__get_file', input: {} }),
    it.does({ kind: 'other', name: 'mcp__cindertrack__goal_prove', input: {} }),
  ].map((row) => sentenceOf(row));
  expect(said).toEqual([
    'Ran npm test', 'Reading a.ts', 'Could not read a.ts', 'Was reading a.ts', 'Was not allowed to read a.ts', 'Writing its next step', 'Edited a.ts and 2 more files', 'Created a.ts', 'Could not edit a.ts',
    'Deleted a.ts', 'Searched for useKept', 'Opened a.dev/docs/x', 'Planned: 1/2 done', 'Used figma get_file', 'Showed a proof',
  ]);
});

test('of several acts the line says what one would look inside for, the most pressing first', () => {
  const it = writer();
  const edit = (...paths: string[]): Act => ({ kind: 'change', files: paths.map((path) => ({ path, how: 'edit' })) });
  const read = it.does({ kind: 'read', path: '/p/src/a.ts' });
  const [bad, good] = [it.does({ kind: 'run', command: 'npm test' }, 'failed'), it.does({ kind: 'run', command: 'npm test' })];
  const says = (...rows: (typeof read)[]) => sumOf(rows, '/p').map(({ before, what, after }) => before + what + after);

  expect(says(read, it.does(edit('/p/a.ts', '/p/b.ts')), it.does(edit('/p/a.ts')), it.does({ kind: 'other', name: 'mcp__figma__get_file', input: {} }), it.does({ kind: 'fetch', address: 'https://www.a.dev/x' }), bad)).toEqual([
    'npm test failed', 'edited b.ts and 1 more file', 'read a.ts', 'opened a.dev', 'used figma',
  ]);
  expect(says(it.does({ kind: 'change', files: [{ path: '/p/a.ts', how: 'new' }] }), it.does({ kind: 'run', command: 'git push' }, 'refused'))).toEqual(['git push not allowed', 'created a.ts']);
  // What went well in the end is no reason to look, and neither is finding nothing.
  expect(says(bad, good)).toEqual(['Ran npm test']);
  expect(says(read, it.does({ kind: 'search', query: 'x' }, 'failed', { exitCode: 1 }))).toEqual(['Read a.ts']);
  // Two files are named, each once, and the others counted. So are the commands from the second on.
  const readsOf = (...paths: string[]) => paths.map((path) => it.does({ kind: 'read', path }));
  expect(says(...readsOf('/p/a.ts', '/p/b.ts', '/p/a.ts'))).toEqual(['Read a.ts', 'b.ts']);
  expect(says(...readsOf('/p/a.ts', '/p/b.ts', '/p/c.ts', '/p/d.ts'), good, it.does({ kind: 'run', command: 'ls' }))).toEqual(['Read a.ts', 'b.ts and 2 more files', 'ran 2 commands']);
  // The tools of Codex are named in another way; of those an agent has in itself nobody asks which server.
  expect(says(read, it.does({ kind: 'other', name: 'github.create_issue', input: {} }))).toEqual(['Read a.ts', 'used github']);
  expect(says(read, it.does({ kind: 'other', name: 'execute', input: {} }))).toEqual(['Read a.ts']);
  expect(says(it.does({ kind: 'search', query: 'x' }), it.does({ kind: 'other', name: 'Skill', input: {} }))).toEqual(['Used Skill']);
  expect(says(read, it.does({ kind: 'other', name: 'mcp__cindertrack__goal_prove', input: {} }))).toEqual(['Showed a proof', 'read a.ts']);
  expect(says(it.does(edit('/home/me/.zshrc', '/p2/x', '../y')), read)).toEqual(['Touched .zshrc', 'x and 1 more file outside the project', 'read a.ts']);
  // Cut off is not done.
  expect(says(read, it.does({ kind: 'run', command: 'npm test' }, 'lost'))).toEqual(['Was running npm test', 'read a.ts']);
});

test('code given to the tool of a server is a command like any other, and a server has its own name', () => {
  const it = writer();
  const tool = (name: string, input: unknown) => it.does({ kind: 'other', name, input });
  const shell = (code: string) => tool('mcp__plugin_box_box__execute', { language: 'shell', code });
  expect(sentenceOf(shell('cd /p && npm test\nnpm run build'))).toBe('Ran npm test');
  expect(sentenceOf(shell('cd "/my p"; ls'))).toBe('Ran ls');
  expect(sentenceOf(shell('cd /p'))).toBe('Ran cd /p');
  expect(sumOf([shell('ls'), shell('pwd')], '/p').map(({ before }) => before)).toEqual(['Ran 2 commands']);
  expect(codeOf(shell('ls').body.act)).toEqual({ text: 'ls', language: 'bash' });
  // Before it runs the person sees which tool it is that asks.
  expect(sentenceOf(shell('ls'), true)).toContain('box execute');
  expect(sentenceOf(tool('mcp__claude_ai_Gmail__search', {}))).toBe('Used Gmail search');
  // A tool of the agent itself, or a field that is no code, is none.
  expect(codeOf({ kind: 'other', name: 'execute', input: { language: 'shell', code: 'ls' } })).toBeNull();
  expect(codeOf({ kind: 'other', name: 'mcp__shop__buy', input: { code: 'SUMMER' } })).toBeNull();
});

test('of an unknown tool the field that says most stands on its line', () => {
  expect(gistOf({ id: 4, query: 'coal\nfire' })).toBe('coal');
  expect(gistOf({ id: 4 })).toBe('4');
  expect(gistOf(undefined)).toBe('');
});

test('our own tools have whole sentences, whichever way an agent calls them', () => {
  const it = writer();
  const other = (name: string) => ({ kind: 'other', name, input: { all: true } }) as const;
  const wait = other('mcp__cindertrack__helper_wait');
  expect((['running', 'ok', 'failed', 'lost', 'refused'] as const).map((state) => sentenceOf(it.does(wait, state)))).toEqual([
    'Waiting for subagents', 'Waited for subagents', 'Could not wait for subagents', 'Waiting for subagents', 'Could not wait for subagents',
  ]);
  expect(sentenceOf(it.does(wait, 'running'), true)).toBe('Waits for your permission: waiting for subagents');
  for (const act of [other('cindertrack.goal_ready'), other('cindertrack_goal_ready'), other('goal_ready'), { kind: 'run', command: 'cindertrack goal ready' } as const])
    expect(sentenceOf(it.does(act))).toBe('Said that the goal is reached');
  expect(sentenceOf(it.does(other('mcp__shop__page_open')))).toBe('Used shop page_open');
  expect([gistOf({ all: true }, true), gistOf({ task: 'x', name: 'reads-the-rows' }, true)]).toEqual(['', 'reads-the-rows']);
});

test('a command that does more than call our tool is shown as it is', () => {
  const it = writer();
  const said = (command: string) => sentenceOf(it.does({ kind: 'run', command }));
  for (const more of [' && rm -rf build', '; rm -rf build', '\nrm -rf build', ' | sh', ' & rm -rf build', ' `rm -rf build`', ' $(rm -rf build)', ' > ~/.zshrc'])
    expect(said(`cindertrack goal ready${more}`), more).toMatch(/^Ran cindertrack goal ready/);
  for (const plain of [' --summary "fast; and small && \\"quiet\\""', " --summary 'a | b\nc'", ' 2>&1', ' \\\n  --all', '\n'])
    expect(said(`cindertrack goal ready${plain}`), plain).toBe('Said that the goal is reached');
});

test('in English what failed says so in words, and what was cut off was being done', () => {
  const it = writer();
  const said = (['ok', 'failed', 'lost', 'refused'] as const).map((state) => sentenceOf(it.does({ kind: 'run', command: 'npm test' }, state)));
  expect(said).toEqual(['Ran npm test', 'Got an error from npm test', 'Was running npm test', 'Was not allowed to run npm test']);
});
