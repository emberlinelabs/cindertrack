import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { after, test } from 'node:test';
import { lineFor } from '../../machines/ssh.ts';
import { terminal } from '../scripts.ts';
import { shells, there } from './there.ts';

const before = (process.env.CINDERTRACK_TEST_THERE ?? '').split(' ').filter(Boolean);
for (const shell of shells) {
  const its = there(shell);
  after(its.close);
  test(`${shell}: a terminal begins in the folder, whatever that is called, and runs the line that was saved`, () => {
    const name = `it's "$(touch made)" \\ é`;
    its.put(`${name}/file`, '');
    const script = terminal(its.at(name), `ls; echo "a'b" $((1+1)) "%s"`);
    // In one word and in lines of numbers: no shell on the way takes the name for anything else.
    assert.match(lineFor(script), /^sh -c '[^']*'$/);
    const [program, ...words] = [...before, shell, '-c', lineFor(script)];
    const { stdout, stderr } = spawnSync(program!, words, { input: 'pwd; echo over\n', env: { ...process.env, SHELL: '/bin/sh' }, encoding: 'utf8' });
    assert.deepEqual(stdout.split('\n').slice(-5), ['file', "a'b 2 %s", its.at(name), 'over', ''], stderr);
    assert.equal(its.has('made'), false);
  });
}
