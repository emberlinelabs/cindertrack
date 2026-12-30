import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reachOn } from '../reach.ts';
import { lookAround } from '../system.ts';
import { shells, there } from './there.ts';

test('a computer says what it is, and what the person has set in their shell there', async () => {
  const its = there(shells[0]!);
  const { master, sh, root } = its;
  // Their home is another one in this test, with start files that talk.
  const start = `echo talks; echo ct-begin; export FROM_THEIRS="two\nlines"; export PATH="$PATH:/only/here"`;
  for (const file of ['.profile', '.bash_profile', '.zprofile']) its.put(file, start);
  const asPerson = { start: (script: string) => master.start(`export HOME="${root}" SHELL=${sh('command -v bash || command -v sh').trim()}\n${script}`) };
  const { called, home, shell, environment, isMac } = await lookAround(reachOn(() => asPerson, () => 'box'));
  assert.match(called, isMac ? /^macOS [\d.]+, / : /^\w.*, \w/);
  assert.equal(home, root);
  assert.equal(environment.FROM_THEIRS, 'two\nlines');
  assert.match(environment.PATH!, /:\/only\/here$/);
  assert.equal(environment.TERM, 'dumb');
  assert.ok(!('SHLVL' in environment));
  assert.equal(sh(`${shell} -c "echo works"`), 'works\n');
  its.close();
});
