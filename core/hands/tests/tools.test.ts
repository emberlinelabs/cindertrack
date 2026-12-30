import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import type { Permission } from '../../../protocol/commands.ts';
import type { Act, Ask } from '../../../protocol/events.ts';
import type { Answer } from '../../agent-tools/tools.ts';
import type { Chat } from '../../store/chats.ts';
import type { FarPlace } from '../far.ts';
import { handsOn } from '../hands.ts';
import { handsLeave } from '../leave.ts';
import { remoteTools, type Done } from '../tools.ts';
import { there } from './there.ts';

const folders: string[] = [];
const closing: (() => void)[] = [];
after(() => { closing.forEach((close) => close()); folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })); });

type Rule = { how: 'refuse' | 'ask' | 'allow'; of: RegExp };

/** A project over there and a chat of it here. `asked`: what a person was shown; each question gets the next of `answers`, or no. */
async function house({ patience = null as number | null, rules = [] as Rule[] } = {}) {
  const its = there('/bin/sh');
  closing.push(its.close);
  const files = mkdtempSync(path.join(tmpdir(), 'ct-hands-'));
  folders.push(files);
  const hands = handsOn({ master: () => its.master, name: () => 'box' });
  await hands.begin();
  let isThere = true;
  const place = (): FarPlace => ({ ...hands.in(its.root), machine: 'box', root: its.root, system: hands.system()! });
  const asked: Act[] = [];
  const choices: Extract<Ask, { kind: 'permission' }>['choices'][] = [];
  const answers: string[] = [];
  const settings = new Map<string, unknown>();
  const done: Done[] = [];
  let permission: Permission = 'edits';
  const put = async (_: string, act: Act, lasting: (typeof choices)[number]) => { asked.push(act); choices.push(lasting); const by = answers.shift() ?? 'no'; return by === 'no' ? 'The person did not allow this.' : { by }; };
  const { tools } = remoteTools({
    far: { at: () => { if (!isThere) throw Object.assign(new Error('gone')); return place(); } },
    may: handsLeave({
      store: { settings: { get: (scope: string, name: string) => settings.get(scope + name), set: (scope: string, name: string, value: unknown) => settings.set(scope + name, value) } as never },
      leave: { put, ask: async (chat, command) => (chat.options.permission === 'free' ? null : put('', { kind: 'run', command }, []).then((said) => (typeof said === 'string' ? said : null))) },
      ruleOnFile: (_, file) => { const its = rules.find(({ of }) => of.test(file)); return its ? { how: its.how, text: String(its.of) } : null; },
    }),
    folderOf: (chatId) => { const folder = path.join(files, chatId); mkdirSync(folder, { recursive: true }); return folder; },
    patienceOf: async () => patience,
    did: (_, __, ___, one) => void done.push(one),
  });
  const chat = (): Chat => ({ id: 'a-chat', projectId: 'p', start: null, options: { permission } }) as unknown as Chat;
  return {
    ...its, asked, choices, answers, done, files,
    as: (now: Permission) => (permission = now),
    lose: () => (isThere = false),
    call: (name: string, input: Record<string, unknown>, gone = new AbortController().signal): Promise<Answer> => {
      const one = tools.find((tool) => tool.name === `remote_${name}`)!;
      return one.run({ chat: chat(), input: one.shape.parse(input), gone, isAgain: false, inLine: (work: () => Promise<unknown>) => work() } as never);
    },
  };
}

test('a file is read in pages, with the numbers of its lines, and a folder is listed', async () => {
  const { call, put, sh } = await house();
  put('src/a.ts', Array.from({ length: 2500 }, (_, at) => `line ${at + 1}`).join('\r\n'));
  put('empty', '');
  sh('mkdir -p src/deep && ln -s a.ts src/b.ts && printf "a\\0b" >bin');
  const first = await call('read', { path: 'src/a.ts' });
  assert.match(first.text, /^1\tline 1\n2\tline 2\n/);
  assert.match(first.text, /\n2000\tline 2000\n\(Lines 1 to 2000 of 2500\. Go on with offset 2001\.\)$/);
  assert.equal((await call('read', { path: 'src/a.ts', offset: 2499, limit: 5 })).text, '2499\tline 2499\n2500\tline 2500\n(The end: 2500 lines.)');
  assert.deepEqual(await call('read', { path: 'src/a.ts', offset: 2501 }), { ok: false, text: 'src/a.ts has only 2500 lines.' });
  assert.deepEqual((await call('read', { path: 'empty' })).text, 'empty is empty.');
  assert.deepEqual((await call('read', { path: 'src' })).text, 'deep/\na.ts\nb.ts -> a.ts');
  assert.deepEqual(await call('read', { path: 'bin' }), { ok: false, text: '"bin" is no text: 3 bytes.' });
  const missing = await call('read', { path: 'src/none.ts' });
  assert.equal(missing.ok, false);
  assert.match(missing.text, /^There is no "src\/none\.ts" in .* on box\. remote_find/);
});

test('one long line does not fill the page', async () => {
  const { call, put } = await house();
  put('min.js', `${'x'.repeat(100_000)}\nend\n`);
  assert.match((await call('read', { path: 'min.js' })).text, /^1\tx{2000}… \(98000 more letters\)\n2\tend$/);
});

test('files are found by what they hold and by their name', async () => {
  const { call, put } = await house();
  put('src/a.ts', 'const one = 1;\n');
  put('src/deep/b.ts', 'one\n');
  put('c.md', 'one\n');
  assert.deepEqual((await call('find', { pattern: 'one', glob: '*.ts' })).text.split('\n').sort(), ['src/a.ts:1: const one = 1;', 'src/deep/b.ts:1: one']);
  assert.equal((await call('find', { pattern: 'one', path: 'src/a.ts' })).text, 'src/a.ts:1: const one = 1;');
  assert.equal((await call('find', { glob: '*.ts', path: 'src' })).text, 'src/a.ts\nsrc/deep/b.ts');
  assert.equal((await call('find', { pattern: 'nowhere' })).text, 'Nothing fits.');
  assert.match((await call('find', { pattern: 'a(' })).text, /^"pattern" is no valid extended regular expression/);
});

test('an edit fits exactly or changes nothing, and leaves every other byte as it was', async () => {
  const { call, put, sh, text, done, at } = await house();
  put('a.txt', 'one\r\ntwo\r\ntwo\r\n');
  sh('chmod 640 a.txt');
  assert.match((await call('edit', { path: 'a.txt', old_string: 'two', new_string: '2' })).text, /stands in "a\.txt" 2 times \(lines 2, 3\)/);
  assert.match((await call('edit', { path: 'a.txt', old_string: '  one\nthree', new_string: '' })).text, /Its first line is at line 1, but blanks or other lines differ/);
  assert.deepEqual([text('a.txt'), done.length], ['one\r\ntwo\r\ntwo\r\n', 0]);
  assert.deepEqual(await call('edit', { path: 'a.txt', old_string: 'one\ntwo', new_string: 'one\nand a half' }), { ok: true, text: 'Changed "a.txt" from line 1 on.' });
  assert.equal(text('a.txt'), 'one\r\nand a half\r\ntwo\r\n');
  assert.match(sh('ls -l a.txt'), /^-rw-r-----/);
  const [change] = (done[0]!.act as Extract<Act, { kind: 'change' }>).files;
  assert.deepEqual([change!.path, change!.how, change!.added, change!.removed], [at('a.txt'), 'edit', 1, 1]);
  put('b.txt', 'x x\n');
  assert.equal((await call('edit', { path: 'b.txt', old_string: 'x', new_string: '$&', replace_all: true })).text, 'Changed "b.txt" in 2 places.');
  assert.equal(text('b.txt'), '$& $&\n');
  // Latin letters of an old file, beside which something is changed.
  sh('printf "caf\\351 one\\n" >old.txt');
  assert.equal((await call('edit', { path: 'old.txt', old_string: 'one', new_string: 'ä' })).ok, true);
  assert.equal(sh('od -An -tx1 old.txt').replace(/\s+/g, ' ').trim(), '63 61 66 e9 20 c3 a4 0a');
});

test('a whole file is written over only as the chat has read it', async () => {
  const { call, put, text } = await house();
  assert.equal((await call('write', { path: 'new/deep/a.txt', content: 'one\n' })).text, 'Made "new/deep/a.txt", 4 bytes.');
  // It knows what it wrote itself.
  assert.equal((await call('write', { path: 'new/deep/a.txt', content: 'two\n' })).text, 'Wrote "new/deep/a.txt", 4 bytes.');
  put('new/deep/a.txt', 'somebody else\r\n');
  const no = await call('write', { path: 'new/deep/a.txt', content: 'three\n' });
  assert.deepEqual([no.ok, text('new/deep/a.txt')], [false, 'somebody else\r\n']);
  assert.match(no.text, /you have not read it as it is now/);
  await call('read', { path: 'new/deep/a.txt' });
  assert.equal((await call('write', { path: 'new/deep/a.txt', content: 'three\nfour\n' })).ok, true);
  assert.equal(text('new/deep/a.txt'), 'three\r\nfour\r\n');
});

test('"Ask first" shows each change before it is made, and what changed while the person thought is not written over', async () => {
  const { call, as, put, text, asked, answers } = await house();
  as('ask');
  put('a.txt', 'one\n');
  assert.deepEqual(await call('edit', { path: 'a.txt', old_string: 'one', new_string: 'two' }), { ok: false, text: 'The person did not allow this.' });
  assert.deepEqual([text('a.txt'), asked.length, (asked[0] as Extract<Act, { kind: 'change' }>).files[0]!.diff!.includes('+two')], ['one\n', 1, true]);
  answers.push('yes');
  assert.equal((await call('edit', { path: 'a.txt', old_string: 'one', new_string: 'two' })).ok, true);
  answers.unshift = () => 0;
  const push = asked.push.bind(asked);
  asked.push = (one) => { put('a.txt', 'three\n'); return push(one); };
  answers.push('yes');
  const late = await call('edit', { path: 'a.txt', old_string: 'two', new_string: 'four' });
  assert.deepEqual([late.ok, text('a.txt')], [false, 'three\n']);
  assert.match(late.text, /changed by somebody else in the meantime/);
});

test('a chat that only reads changes nothing', async () => {
  const { call, as, put, text, asked } = await house();
  put('a.txt', 'one\n');
  for (const mode of ['read', 'plan'] as const) {
    as(mode);
    assert.match((await call('edit', { path: 'a.txt', old_string: 'one', new_string: 'two' })).text, /only reads and plans/);
    assert.match((await call('write', { path: 'b.txt', content: '' })).text, /only reads and plans/);
    assert.equal((await call('read', { path: 'a.txt' })).ok, true);
  }
  assert.deepEqual([text('a.txt'), asked], ['one\n', []]);
});

test('nothing outside the project is read or changed unasked, wherever a link leads; a yes for the chat holds for that place alone', async () => {
  const { call, sh, asked, choices, answers } = await house();
  const outside = there('/bin/sh');
  closing.push(outside.close);
  outside.put('key', 'secret\n');
  outside.put('other', 'other\n');
  sh(`ln -s ${outside.at('key')} out`);
  assert.deepEqual(await call('read', { path: 'out' }), { ok: false, text: 'The person did not allow this.' });
  assert.deepEqual(asked, [{ kind: 'read', path: outside.at('key') }]);
  assert.deepEqual(choices[0], [{ id: 'chat', allows: true, lasts: 'chat', rule: outside.at('key') }]);
  answers.push('chat');
  assert.equal((await call('read', { path: 'out' })).text, '1\tsecret');
  assert.equal((await call('read', { path: outside.at('key') })).text, '1\tsecret');
  assert.equal(asked.length, 2);
  assert.equal((await call('read', { path: outside.at('other') })).ok, false);
  // To read it was allowed, to change it was not.
  assert.equal((await call('edit', { path: 'out', old_string: 'secret', new_string: 'x' })).ok, false);
  assert.equal((await call('write', { path: outside.at('new'), content: 'x' })).ok, false);
  assert.deepEqual([outside.text('key'), outside.has('new'), asked.length], ['secret\n', false, 5]);
  assert.equal((await call('find', { pattern: 'secret', path: outside.root })).ok, false);
});

test('what starts programs is asked for also where edits go unasked, and the rules of the person hold', async () => {
  const { call, put, asked, answers, text } = await house({ rules: [{ how: 'refuse', of: /\.env$/ }, { how: 'ask', of: /careful/ }] });
  put('.git/hooks/post-commit', 'one\n');
  put('.env', 'KEY=1\n');
  put('careful', 'one\n');
  assert.equal((await call('edit', { path: '.git/hooks/post-commit', old_string: 'one', new_string: 'two' })).ok, false);
  assert.equal(asked.length, 1);
  assert.match((await call('read', { path: '.env' })).text, /A rule of the person refuses this/);
  assert.equal((await call('read', { path: 'careful' })).ok, false);
  assert.equal((await call('find', { pattern: 'KEY|one' })).text, 'Nothing fits.\n(Left out what stands in files of which a rule of the person speaks.)');
  answers.push('yes');
  assert.equal((await call('edit', { path: 'careful', old_string: 'one', new_string: 'two' })).ok, false, 'to read it was not allowed yet');
  assert.equal(text('careful'), 'one\n');
});

test('a command says how it ended, and of a long output the beginning, the end and where all of it lies', async () => {
  const { call, as, put, done, files } = await house();
  as('free');
  put('sub/x', '');
  assert.match((await call('run', { command: 'ls; echo "a\'b" >&2', folder: 'sub' })).text, /^Exit code 0 after 1 s\.\nx\na'b\n$/);
  const failed = await call('run', { command: 'exit 3' });
  assert.deepEqual(failed, { ok: false, text: 'Exit code 3 after 1 s. It printed nothing.' });
  const { act, output } = done.at(-1)!;
  assert.deepEqual([(act as { command: string }).command, output!.exitCode], ['exit 3', 3]);
  const long = await call('run', { command: 'i=0; while [ $i -lt 9000 ]; do echo "line $i"; i=$((i+1)); done' });
  assert.match(long.text, /^Exit code 0 after \d+ s\.\nline 0\nline 1\n/);
  assert.match(long.text, /line 8999\n$/);
  assert.ok(long.text.length < 17_000, String(long.text.length));
  const [, where] = /All of it: remote_read (\S+) …\]/.exec(long.text)!;
  assert.ok(where!.startsWith(files));
  assert.equal(readFileSync(where!, 'utf8').split('\n').length, 9001);
  assert.match((await call('read', { path: where!, offset: 5000, limit: 1 })).text, /^5000\tline 4999\n/);
  // Nothing else of this computer can be read in that way: it is taken for a place over there.
  as('edits');
  writeFileSync(path.join(files, 'of-another-chat'), 'mine');
  assert.equal((await call('read', { path: path.join(files, 'of-another-chat') })).ok, false);
});

test('a command that takes too long is ended with all it started, also where the agent would not wait so long', async () => {
  const { call, as, sh } = await house({ patience: 6_000 });
  as('free');
  const mark = String(71_000 + Math.floor(Math.random() * 9000));
  const late = await call('run', { command: `echo begun; sleep ${mark} & sleep ${mark}`, timeout: 60 });
  assert.match(late.text, /^Ended after 1 s: its time was over\. Give it more with "timeout" if it needs that\.\nbegun\n$/);
  assert.equal(sh(`ps -A -o args= | grep -c "[s]leep ${mark}" || true`).trim(), '0');
});

test('when the line breaks in the middle of a command the agent is told that nobody knows', async () => {
  const { call, as, cut } = await house();
  as('free');
  const running = call('run', { command: 'echo begun; sleep 5' });
  await new Promise((resolve) => setTimeout(resolve, 700));
  cut();
  assert.match((await running).text, /^The line to box broke in the middle of this, so nobody knows whether it was done\. Look first, and run it again only if it was not\. Until then it had printed:\nbegun\n$/);
});
