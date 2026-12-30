// A Linux behind a Windows: what is asked of `wsl.exe`, and what is read out of its answers. The way through it is in `windows.test.ts`.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { until } from '../../tests/house.ts';
import { json, strangeMachine, type Plays } from './strange.ts';
import { distrosIn, inDistro, listing, terminalIn, wordsIn } from '../wsl.ts';

/** As `wsl.exe --list --verbose` prints it (`WslClient.cpp`), in UTF-16 with the line ends of Windows. */
const printed = (...lines: string[]) => Buffer.from(`${lines.join('\r\n')}\r\n`, 'utf16le');
const header = '  NAME                   STATE           VERSION';

test('no sign stands in a command line that cmd, PowerShell or wsl.exe could read otherwise', () => {
  const names = ['Ubuntu', 'Ubuntu-24.04', 'kali-linux', 'openSUSE-Leap-15.6', 'my_own.one', '22.04'];
  for (const line of [listing, 'exec cat', ...names.flatMap((name) => [inDistro(name, 'sh'), inDistro(name, 'cat')])]) assert.match(line, /^[\w.-]+(?: [\w.-]+)*$/);
  assert.equal(inDistro('Ubuntu-24.04', 'sh'), 'wsl.exe -d Ubuntu-24.04 --exec sh');
  // WSL lets nobody call one so. What is written down here may have been changed by hand all the same.
  for (const name of ['', '-d', '--shutdown', 'a b', 'a&calc.exe', 'a|b', '%PATH%', '$x', "a'b", 'a"b', 'a;b', 'a`b', 'a\nb', 'x'.repeat(300)]) assert.throws(() => inDistro(name, 'sh'), /strange Linux/, JSON.stringify(name));
});

test('a script for a terminal goes along between two double quotes, with no sign that counts inside of them', () => {
  const script = 'cd -- "$HOME/%PATH%/a b" && printf "it`s ^here!\\n"';
  const [, inside = ''] = /^wsl\.exe -d Ubuntu --exec bash -c "([^"]*)"$/.exec(terminalIn('Ubuntu', script)) ?? [];
  assert.doesNotMatch(inside, /[$`%!^'\\]/);
  assert.equal(Buffer.from(/^bash <\(echo (\S+)\|base64 -d\)$/.exec(inside)?.[1] ?? '', 'base64').toString(), script);
});

test('the list is read with the one that is taken by itself first, and without those of other programs', () => {
  assert.deepEqual(distrosIn(printed(header, '  docker-desktop         Running         2', '  Debian                 Stopped         2', '* Ubuntu-24.04           Running         2', '  old                    Stopped         1')), ['Ubuntu-24.04', 'Debian', 'old']);
  for (const name of ['docker-desktop-data', 'rancher-desktop', 'rancher-desktop-data', 'podman-machine-default', 'podman-net-usermode']) assert.deepEqual(distrosIn(printed(header, `* ${name}   Running         2`)), [], name);
  // PowerShell takes it for text of its own and gives each line an end of its own, which shifts all that follows by a byte.
  const shifted = Buffer.concat([Buffer.from(header, 'utf16le'), Buffer.from('\r\0\r\n\0'), Buffer.from('* Ubuntu   Running         2', 'utf16le'), Buffer.from('\r\0\r\n\0'), Buffer.from('  Debian   Stopped         2', 'utf16le')]);
  assert.deepEqual(distrosIn(shifted), ['Ubuntu', 'Debian']);
  // `WSL_UTF8=1`.
  assert.deepEqual(distrosIn(Buffer.from(`${header}\r\n* Ubuntu   Running         2\r\n`)), ['Ubuntu']);
  assert.deepEqual(distrosIn(Buffer.from('')), []);
  assert.deepEqual(distrosIn(Buffer.from('bash: line 1: wsl.exe: command not found\n')), []);
});

test('where there is no list, it is said why in the words of that Windows', () => {
  assert.equal(wordsIn(printed('', 'Windows Subsystem for Linux has no installed distributions.', 'You can resolve this by installing a distribution')), 'Windows Subsystem for Linux has no installed distributions.');
  assert.equal(wordsIn(printed('システムはファイルにアクセスできません。')), 'システムはファイルにアクセスできません。');
  assert.equal(wordsIn(Buffer.from('The file cannot be accessed by the system.\r\n')), 'The file cannot be accessed by the system.');
  assert.equal(wordsIn(Buffer.from("\u001b[31;1mexec: \u001b[31;1mThe term 'exec' is not recognized.\u001b[0m\n")), "exec: The term 'exec' is not recognized.");
  assert.equal(wordsIn(Buffer.from('')), '');
});

const running = 'ct-runs yes\nct-node 26.0.0\nct-own {"running":true,"version":"2.0.0","address":"http://127.0.0.1:3010"}\n';
/** `isHeld`: whether something could be started there that keeps the Linux awake. */
const windows = (t: TestContext, its: Plays['windows'], more: Plays = {}, isHeld = true) =>
  strangeMachine(t, { windows: its, http: { '/health': json({ ok: true, name: 'cindertrack' }) }, run: async (script) => (script.includes('keep-linux') ? `ct-held ${isHeld ? 'yes' : 'no'}\n` : running), ...more });

test('the only Linux of a Windows is taken without a question, and the next time at once', async (t) => {
  const { machine, kept, opened } = await windows(t, { all: ['Ubuntu'] });
  assert.deepEqual([machine.line().state, machine.line().distro, kept.distro], ['on', { all: ['Ubuntu'], its: 'Ubuntu' }, 'Ubuntu']);
  assert.deepEqual(opened, [null, 'Ubuntu']);
  const again = await windows(t, { all: ['Ubuntu'] }, { kept: { distro: 'Ubuntu' } });
  assert.deepEqual([again.machine.line().state, again.opened], ['on', ['Ubuntu']]);
  assert.equal((await strangeMachine(t)).machine.line().distro, null, 'no Windows');
});

test('of several the person says which, and nothing goes on before that', async (t) => {
  const { machine, kept, opened } = await windows(t, { all: ['Ubuntu', 'Debian'] });
  assert.deepEqual([machine.line().state, machine.line().distro], ['pick-distro', { all: ['Ubuntu', 'Debian'], its: null }]);
  assert.throws(() => machine.pick('Fedora'), { code: 'no-such-linux' });
  machine.pick('Debian');
  await until(() => machine.isOn());
  assert.deepEqual([kept.distro, opened], ['Debian', [null, 'Debian']]);
  assert.throws(() => machine.pick('Ubuntu'), { code: 'no-such-linux' }, 'its chats and agents are in the other one');
});

test('a Windows without a Linux says why in its own words, and what is none at all says the first thing it said', async (t) => {
  const none = await windows(t, { all: [], said: 'Windows Subsystem for Linux has no installed distributions.' });
  assert.deepEqual([none.machine.line().state, none.machine.line().words, none.machine.line().distro], ['pick-distro', 'Windows Subsystem for Linux has no installed distributions.', { all: [], its: null }]);
  const shut = await strangeMachine(t, { refuses: 'This account is currently not available.' });
  assert.deepEqual([shut.machine.line().state, shut.machine.line().words, shut.machine.line().distro], ['failed', 'This account is currently not available.', null]);
});

test('a chosen Linux that is gone is asked for anew, also when only one is left, and one that does not begin is tried again', async (t) => {
  const { machine, kept } = await windows(t, { all: ['Ubuntu'] }, { kept: { distro: 'Old', core: 'theirs' } });
  assert.deepEqual([machine.line().state, machine.line().distro?.all, kept.distro], ['pick-distro', ['Ubuntu'], 'Old']);
  machine.pick('Ubuntu');
  // Another Linux is another computer: what let us in at the one before is worth nothing there.
  assert.deepEqual([kept.distro, kept.token, kept.core], ['Ubuntu', null, null]);
  const slow = await windows(t, { all: ['Ubuntu'], broken: ['Ubuntu'] }, { kept: { distro: 'Ubuntu' } });
  assert.deepEqual([slow.machine.line().state, slow.machine.line().words, slow.kept.distro], ['failed', 'Ubuntu did not begin', 'Ubuntu']);
});

test('it is said when nothing keeps that Linux awake, and when Windows does not hand its port on', async (t) => {
  const loose = await windows(t, { all: ['Ubuntu'] }, {}, false);
  assert.equal(loose.machine.line().state, 'on');
  assert.match(loose.machine.line().words, /^Nothing could be started there that keeps this Linux awake\./);
  const shut = await windows(t, { all: ['Ubuntu'] }, { http: { '/health': (request) => void request.destroy() } });
  assert.equal(shut.machine.line().state, 'failed');
  assert.match(shut.machine.line().words, /port 3010 of that Windows\. .*localhostForwarding/);
});
