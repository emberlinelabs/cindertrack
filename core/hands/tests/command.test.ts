import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { commandsOn, type Ran } from '../command.ts';
import { FarFault } from '../files.ts';
import { Away, reachOn } from '../reach.ts';
import { shells, there } from './there.ts';

const opened: ReturnType<typeof there>[] = [];
after(() => opened.forEach((one) => one.close()));
function house(shell: string) {
  const its = there(shell);
  opened.push(its);
  const path = its.sh('echo "$PATH"').trim();
  const commands = commandsOn(reachOn(() => its.master, () => 'box'), its.root, () => ({ shell: 'sh', environment: { PATH: path, HOME: its.root, ODD: 'a \\n "b"\nc', name: 'theirs' } }));
  async function run(command: string, more: Partial<Parameters<typeof commands.run>[1]> = {}): Promise<Ran & { text: string }> {
    let text = '';
    const ran = await commands.run(command, { within: 60_000, gone: new AbortController().signal, heard: (piece) => (text += piece), ...more });
    return { ...ran, text };
  }
  /** Whether something with this word in its line runs there. */
  const runs = (word: string) => its.sh(`ps -A -o args= 2>/dev/null | grep -v grep | grep -c ${word} || true`).trim() !== '0';
  const until = async (holds: () => boolean) => { for (const giveUp = Date.now() + 15_000; !holds(); ) { assert.ok(Date.now() < giveUp, 'it never came'); await new Promise((resolve) => setTimeout(resolve, 20)); } };
  return { ...its, run, runs, until };
}
/** A number of seconds nobody else sleeps, to be known by. */
let count = 1_000_000 + Math.floor(Math.random() * 1_000_000) * 10;
const nap = () => String(++count);

for (const shell of shells) {
  test(`${shell}: a command runs in the folder, with the person's environment, and says all in its order and its code`, async () => {
    const { run, root, sh } = house(shell);
    sh('mkdir -p "a folder"');
    const { how, code, text } = await run('pwd; echo aside >&2; printf "%s|" "$ODD" "$name" "$root" "$its"; cat; echo end; exit 7', { folder: 'a folder' });
    assert.deepEqual([how, code, text], ['over', 7, `${root}/a folder\naside\na \\n "b"\nc|theirs|||end\n`]);
    assert.equal((await run('kill -INT $$; echo no')).code, 130);
    assert.equal((await run('echo "ct-over 0" >&2; exit 3')).code, 3);
    assert.equal((await run("printf '%s|' 'it'\"'\"'s' \\\\ '\\n'")).text, "it's|\\|\\n|");
  });

  test(`${shell}: to stop one ends all it has started, also what asks to be left alone`, async () => {
    const { run, runs, until } = house(shell);
    const [plain, deaf, apart] = [nap(), nap(), nap()];
    const stop = new AbortController();
    const running = run(`sleep ${plain} & sh -c "trap : TERM; sleep ${deaf}; sleep ${deaf}" & (setsid sleep ${apart} 2>/dev/null || perl -e "setpgrp; exec qw(sleep ${apart})") & echo begun; wait`, { gone: stop.signal });
    await until(() => [plain, deaf, apart].every(runs));
    stop.abort();
    assert.equal((await running).how, 'stopped');
    await until(() => ![plain, deaf, apart].some(runs));
  });

  test(`${shell}: when the line breaks nobody knows how it went, and nothing of it goes on there`, async () => {
    const { run, runs, until, cut } = house(shell);
    const its = nap();
    const running = run(`sleep ${its}; echo late`);
    await until(() => runs(its));
    cut();
    await assert.rejects(running, Away);
    await until(() => !runs(its));
  });

  test(`${shell}: what it leaves running with an output of its own goes on, and nothing left holds the call`, async () => {
    const { run, runs, until, sh } = house(shell);
    const [free, held] = [nap(), nap()];
    assert.equal((await run(`nohup sleep ${free} >/dev/null 2>&1 & sleep ${held} & echo done`)).text, 'done\n');
    assert.ok(runs(free));
    sh(`ps -A -o pid= -o args= | grep -E "[s]leep (${free}|${held})" | while read -r pid rest; do kill $pid; done`);
    await until(() => !runs(free));
  });

  test(`${shell}: one that takes too long is ended, and what it said until then is here`, async () => {
    const { run, runs, until } = house(shell);
    const its = nap();
    const { how, text } = await run(`echo begun; sleep ${its}`, { within: 700 });
    // Some shells also say that what they waited for was ended.
    assert.deepEqual([how, text.split('\n')[0]], ['late', 'begun']);
    await until(() => !runs(its));
  });

  test(`${shell}: it runs in the project, and elsewhere only where the person agreed to`, async () => {
    const { root, run, sh } = house(shell);
    sh('mkdir -p out && ln -s / away');
    await assert.rejects(run('pwd', { folder: 'away' }), (error: FarFault) => error.why === 'outside' && error.real === '/');
    assert.equal((await run('pwd', { folder: 'away', agreed: '/' })).text, '/\n');
    await assert.rejects(run('pwd', { folder: 'none' }), (error: FarFault) => error.why === 'missing');
    assert.equal((await run('pwd', { folder: `${root}/out` })).text, `${root}/out\n`);
  });
}
