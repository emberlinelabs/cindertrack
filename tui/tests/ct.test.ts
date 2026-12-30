// `ct` against the made-up core of `world.ts`: what is sent, what is kept, and that the terminal is given back.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { isOld, isOlder, keys, openScreen, program, why } from './screen.ts';
import { openWorld, rowsOf } from './world.ts';

const skip = why;

test('ct is as new as its source', { skip: !program && why }, () => assert.ok(!isOld, `Build it again: cargo build ${program!.includes('release') ? '--release ' : ''}in tui/`));

test('a program is old when a source was changed after it or is gone', (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'ct old-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const [built, source] = [path.join(folder, 'ct'), path.join(folder, 'main.rs')];
  for (const file of [built, source]) writeFileSync(file, '');
  writeFileSync(`${built}.d`, `${built}: ${source}\n`.replaceAll('ct old-', 'ct\\ old-'));
  utimesSync(built, 2, 2);
  utimesSync(source, 1, 1);
  assert.equal(isOlder(built), false);
  utimesSync(source, 3, 3);
  assert.equal(isOlder(built), true);
  rmSync(source);
  assert.equal(isOlder(built), true);
});

async function open(t: TestContext, how: Parameters<typeof openScreen>[1] = {}, world: Parameters<typeof openWorld>[1] = {}) {
  const home = mkdtempSync(path.join(tmpdir(), 'ct-'));
  const core = await openWorld(home, { language: 'en', ...world });
  const screen = openScreen(home, how);
  t.after(() => { screen.close(); core.close(); rmSync(home, { recursive: true, force: true }); });
  await screen.sees('Awaiting decision');
  await screen.sees('Opus 5.6');
  return { home, core, screen };
}
async function goTo(screen: Awaited<ReturnType<typeof open>>['screen'], words: string, title: string) {
  screen.press(keys.find);
  await screen.sees('Find chats, messages');
  screen.press(words);
  await screen.sees(new RegExp(`Chats *\\n.*${title}`));
  screen.press(keys.enter);
  await screen.sees(() => screen.line(0).includes(title));
}

test('it is let in by a code, as every device is, and keeps its key for nobody else', { skip, timeout: 90_000 }, async (t) => {
  const { home } = await open(t, {}, { paired: false });
  assert.deepEqual(JSON.parse(readFileSync(path.join(home, 'ct.json'), 'utf8')), { token: 'ours' });
});

test('a message is sent once, also when the line breaks, and a Stop is never sent late', { skip, timeout: 90_000 }, async (t) => {
  const { core, screen } = await open(t);
  await goTo(screen, 'whole', 'Test the whole checkout flow');
  screen.press('first', keys.enter);
  await screen.sees(() => core.acts('send').length === 1);
  core.away();
  await screen.sees('No connection');
  screen.press(keys.esc);
  await screen.sees('Not done, there is no connection');
  screen.press('second', keys.newLine, 'line', keys.enter);
  await screen.sees('Goes when the connection is back');
  core.back();
  await screen.sees(() => core.acts('send').some((action) => action.type === 'send' && action.message.text === 'second\nline'));
  assert.equal(core.acts('stop').length, 0);
  assert.equal(new Set(core.acts('send').map((action) => action.type === 'send' && action.message.id)).size, 2);
});

test('a permission is answered by its own keys, not by one that was on its way, and not by words', { skip, timeout: 90_000 }, async (t) => {
  const { core, screen } = await open(t);
  // Enter opens the chat; one more in the same moment has to do nothing.
  screen.press(keys.find);
  await screen.sees('Find chats, messages');
  screen.press('conflicts');
  await screen.sees(/Chats *\n.*Fix conflicts/);
  screen.press(keys.enter);
  await screen.sees('wants to run a command');
  screen.press(keys.enter);
  screen.press('yes please');
  await screen.sees('› yes please');
  assert.equal(core.acts('answer').length, 0, 'nothing was answered yet');
  // Its first moment is over once an Enter counts; until then each is passed over.
  await screen.sees(() => (core.acts('answer').length === 0 && screen.press(keys.enter), core.acts('answer').length > 0));
  const [answer] = core.acts('answer');
  assert.deepEqual(answer!.type === 'answer' && answer.answer, { kind: 'choice', choiceId: 'no', note: 'yes please' }, 'words are told with a no');
});

test('pasted lines stand in the box and send nothing', { skip, timeout: 90_000 }, async (t) => {
  const { core, screen } = await open(t);
  await goTo(screen, 'smoother', 'A smoother app');
  screen.press('\x1b[200~one\rtwo\x1b[31m\r\x03\x1b[201~');
  await screen.sees(/› one *\n.* two/);
  assert.equal(core.acts('send').length, 0);
});

test('what was written stays over a restart, and one is where one was', { skip, timeout: 90_000 }, async (t) => {
  const { home, core, screen } = await open(t);
  await goTo(screen, 'smoother', 'A smoother app');
  core.away();
  await screen.sees('No connection');
  screen.press('half a thought');
  await screen.sees('half a thought');
  screen.its.kill('SIGTERM');
  await screen.sees(() => screen.ended() !== null);
  const again = openScreen(home);
  t.after(() => again.close());
  await again.sees('half a thought');
  await again.sees(() => again.line(0).includes('A smoother app'));
});

test('words of a chat that has not begun are kept though it is killed', { skip, timeout: 90_000 }, async (t) => {
  const { home, screen } = await open(t);
  await screen.sees('Awaiting decision');
  screen.press(keys.new);
  screen.press('half a thought');
  await screen.sees(() => readFileSync(path.join(home, 'ct-place.json'), { encoding: 'utf8', flag: 'a+' }).includes('half a thought'));
  screen.its.kill('SIGKILL');
  await screen.sees(() => screen.ended() !== null);
  const again = openScreen(home);
  t.after(() => again.close());
  await again.sees('half a thought');
});

test('the terminal is given back whole, however it ends', { skip, timeout: 90_000 }, async (t) => {
  for (const end of ['keys', 'SIGTERM', 'SIGHUP'] as const) {
    const { screen } = await open(t);
    if (end === 'keys') {
      screen.press(keys.leave);
      await screen.sees('Press ^C once more');
      screen.press(keys.leave);
    } else screen.its.kill(end);
    await screen.sees(() => screen.ended() !== null);
    const { modes, buffer } = screen.terminal;
    assert.deepEqual([buffer.active.type, modes.mouseTrackingMode, modes.bracketedPasteMode, modes.sendFocusMode, modes.wraparoundMode], ['normal', 'none', false, false, true], end);
    assert.match(screen.raw(), /\x1b\[\?25h[^]*$/, 'the caret is there again');
    assert.equal(screen.ended()!.exitCode, 0, end);
  }
});

test('it fits every size, and nothing is drawn while nothing happens', { skip, timeout: 90_000 }, async (t) => {
  const { screen } = await open(t, { cols: 160, rows: 45 });
  await goTo(screen, 'smoother', 'A smoother app');
  for (const [cols, rows] of [[80, 24], [60, 20], [30, 8], [200, 60], [120, 36]] as const) {
    screen.resize(cols, rows);
    await screen.sees(cols < 40 ? 'Message' : /Message Claude/);
    await screen.sees(() => screen.line(rows - 1).trim() !== '');
  }
});

test('it stops for the shell and comes back with fg', { skip: skip || (process.platform === 'win32' && 'there is no such stop'), timeout: 90_000 }, async (t) => {
  const home = mkdtempSync(path.join(tmpdir(), 'ct-'));
  const core = await openWorld(home, { language: 'en' });
  const shell = openScreen(home, { command: '/bin/bash', args: ['--norc', '--noprofile', '-i'], env: { PS1: 'shell> ', BASH_SILENCE_DEPRECATION_WARNING: '1' } });
  t.after(() => { shell.close(); core.close(); rmSync(home, { recursive: true, force: true }); });
  await shell.sees('shell>');
  shell.press(`${program}\r`);
  await shell.sees('Awaiting decision');
  shell.press(keys.stopHere);
  await shell.sees('Stopped');
  assert.equal(shell.terminal.modes.mouseTrackingMode, 'none');
  shell.press('fg\r');
  await shell.sees('Awaiting decision');
  shell.press(keys.leave);
  await shell.sees('Press ^C once more');
  shell.press(keys.leave);
  await shell.sees(() => shell.terminal.buffer.active.type === 'normal');
  shell.press('echo $((40 + 2))\r');
  await shell.sees(/^42$/m);
});

test('a form of a tool server is filled in line by line, and only what fits is sent', { skip, timeout: 90_000 }, async (t) => {
  const schema = { type: 'object', required: ['zone', 'count'], properties: { zone: { type: 'string', title: 'Zone', enum: ['north', 'south'] }, count: { type: 'integer', title: 'How many', maximum: 9 }, loud: { type: 'boolean', title: 'Loud' } } };
  const rows = { sync: () => rowsOf(
    [2, 'words', { who: 'person', text: 'Deploy it', files: [] }],
    [2, 'turn', { woken: false, endedAt: null, how: 'running', model: 'Opus 5.6', used: { input: 1, cacheRead: 1, cacheWritten: 1, output: 1 } }],
    [1, 'ask', { askId: 'form1', state: 'open', answer: null, by: null, ask: { kind: 'form', server: 'deploys', text: 'Where shall it go?', schema } }],
  ) };
  const { core, screen } = await open(t, {}, { rows });
  await goTo(screen, 'conflicts', 'Fix conflicts');
  await screen.sees('Where shall it go?');
  // The first press may come too early to count. The next waits: one too many would go into the form that opens meanwhile.
  let pressedAt = 0;
  await screen.sees(() => {
    const isOpen = screen.text().includes('How many');
    if (!isOpen && Date.now() - pressedAt > 3_000) (pressedAt = Date.now(), screen.press(keys.enter));
    return isOpen;
  });
  screen.press(keys.enter);
  await screen.sees('south');
  screen.press(keys.down, keys.enter, keys.down, keys.enter);
  await screen.sees(/How many\s*\n/);
  screen.press('12', keys.enter);
  await screen.sees('the server does not take this');
  screen.press(keys.enter);
  await screen.sees(/How many\s*\n/);
  screen.press('3', keys.enter, keys.down, keys.enter);
  await screen.sees('[x] Loud');
  screen.press(keys.down, keys.enter);
  await screen.sees(() => core.acts('answer').length === 1);
  assert.deepEqual((core.acts('answer')[0] as { answer: unknown }).answer, { kind: 'form', sent: true, values: { zone: 'south', count: 3, loud: true } });
});

test('a device from outside is asked about where one looks after making a code, with its words, and Enter alone lets nobody in', { skip, timeout: 90_000 }, async (t) => {
  const { core, screen } = await open(t);
  screen.press(keys.find);
  await screen.sees('Find chats, messages');
  screen.press('Phone and devices');
  await screen.sees(/Phone and devices[^]*Phone and devices/);
  screen.press(keys.enter);
  await screen.sees('Show a code for another device');
  assert.doesNotMatch(screen.text(), /wants in/);
  const knock = { id: 'k', name: 'iPhone · Safari', words: 'amber otter', until: Date.now() + 300_000, code: 'ABCD' };
  for (const [press, isLetIn] of [[[keys.enter], false], [[keys.down, keys.enter], true]] as const) {
    core.knocks = [knock];
    core.say({ type: 'changed', topics: ['knocks'] });
    await screen.sees(/iPhone · Safari wants in from outside.*amber otter/);
    // It may have come over the line one stood at, which stays the chosen one.
    await screen.sees(() => { if (!/▎ *iPhone/.test(screen.text())) screen.press(keys.up); return /▎ *iPhone/.test(screen.text()); });
    // For a moment after the lines have moved Enter does nothing.
    let at = 0;
    await screen.sees(() => {
      const isAsked = screen.text().includes('Let it in only if');
      if (!isAsked && performance.now() - at > 500) { at = performance.now(); screen.press(keys.enter); }
      return isAsked;
    });
    screen.press(...press);
    await screen.sees(() => core.said.length > 0 && !screen.text().includes('wants in'));
    assert.deepEqual(core.said.splice(0), [['/api/knocks/k', { isLetIn }]]);
  }
});

test('in a pipe it reads nothing by halves, and minds nobody who has gone', { skip: skip || process.platform === 'win32', timeout: 90_000 }, () => {
  const env = { ...process.env, LANG: 'en_US.UTF-8', CINDERTRACK_HOME: path.join(tmpdir(), 'ct-no-such-home') };
  const large = spawnSync(program!, ['-p', 'review this'], { env, input: Buffer.alloc(1_000_001, 'a') });
  assert.deepEqual([large.status, /over 1 MB/.test(String(large.stderr))], [1, true], String(large.stderr));
  const gone = spawnSync('/bin/bash', ['-c', '"$0" --help | true; exit ${PIPESTATUS[0]}', program!], { env });
  assert.deepEqual([gone.status, String(gone.stderr)], [0, '']);
});
