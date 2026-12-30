// The real `claude` paid by key, on a stand-in for its provider: no account and no key that is one.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';

import { credits } from '../credits.ts';
import { openChat as open, openWorld } from './world.ts';

const { standIn, environment, home, start } = await openWorld();
const chats: Awaited<ReturnType<typeof open>>[] = [];
after(() => Promise.all(chats.map(({ agent }) => agent.close())));
const openChat: typeof open = async (input) => {
  const chat = await open(input);
  chats.push(chat);
  return chat;
};
const key = 'sk-ant-api03-only-for-the-stand-in';
const keyFile = path.join(home, "the owner's.key");
fs.writeFileSync(keyFile, key, { mode: 0o600 });
const free = { model: 'claude-sonnet-5-6', effort: null, permission: 'free', fast: true } as const;

test('a key is tried with the list of models, and nothing else is one', async () => {
  standIn.keys.add(key);
  await credits.check(key, environment);
  const before = standIn.asked.length;
  for (const wrong of ['sk-ant-api03-of-nobody-at-all', 'sk-ant-admin01-of-all-of-them', 'sk-ant-oat01-a-sign-in-of-claude-ai', '']) await assert.rejects(credits.check(wrong, environment), { code: 'wrong-key' });
  await assert.rejects(credits.check(key, { ANTHROPIC_BASE_URL: 'http://127.0.0.1:1' }), { code: 'no-answer' });
  assert.equal(standIn.asked.length, before, 'no words were asked for');
});

test('the key pays past the sign-in and past another key in the settings, and no command and no list of processes has it', async () => {
  fs.mkdirSync(environment.CLAUDE_CONFIG_DIR!, { recursive: true });
  const settings = path.join(environment.CLAUDE_CONFIG_DIR!, 'settings.json');
  fs.writeFileSync(settings, JSON.stringify({ env: { ANTHROPIC_API_KEY: 'of-another-account' } }));
  const from = standIn.asked.length;
  const chat = await openChat(start({ options: free, credits: { keyFile, budget: 5 } }));
  let processes = '';
  standIn.before = () => void (processes ||= execFileSync('ps', process.platform === 'darwin' ? ['-Aww', '-E', '-o', 'command='] : ['axewwo', 'command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
  await chat.say('run: env; echo the end\nsay: Done');
  assert.equal((await chat.turns(1)).how, 'done');
  standIn.before = null;
  assert.deepEqual([...new Set(standIn.asked.slice(from).map((one) => one.key))], [key]);
  assert.ok(standIn.asked.slice(from).every(({ tools, body }) => !tools.includes('Agent') && !tools.includes('Task') && Number(body.max_tokens) <= credits.answer));
  assert.match(JSON.stringify(chat.acts('ok')), /the end/, 'the command ran, without a question');
  assert.match(processes, /apiKeyHelper[^\n]*s\.key/, 'the list has the place of the key');
  assert.match(processes, /CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1/, 'the person agreed to go on by key');
  assert.ok(!processes.includes(key) && !JSON.stringify(chat.events).includes(key));
  assert.ok(chat.all('used').filter(({ input }) => input > 0).every(({ byKey }) => byKey));
  await chat.agent.close();
  fs.rmSync(settings);
});

test('a run tells what it cost by itself, also when it goes on with a session, and ends its turn after the step that reaches its budget', async () => {
  const first = await openChat(start({ options: free, credits: { keyFile, budget: 5 } }));
  await first.say('say: one');
  await first.turns(1);
  const cost = first.all('used').at(-1)!.cost!;
  assert.ok(cost > 0);
  const { agentSession } = first.all('identity').at(-1)!;
  await first.agent.close();

  const from = standIn.asked.length;
  const input = start({ options: free, credits: { keyFile, budget: cost * 1.5 } });
  const next = await openChat({ ...input, folder: input.folder, resume: { agentSession, asNew: false } });
  await next.say('run: echo a\nrun: echo b\nrun: echo c\nsay: end');
  const over = await next.turns(1);
  assert.deepEqual([over.how, over.error?.code], ['failed', 'budget_exhausted']);
  assert.equal(standIn.asked.length - from, 2, 'the second step reached it, and no third was asked for');
  assert.ok(Math.abs(next.all('used').at(-1)!.cost! - 2 * cost) < 1e-9, 'without what the session had cost before');
  await next.agent.close();

  const last = await openChat(start({ options: free, credits: { keyFile, budget: cost / 2 } }));
  await last.say('say: whole');
  assert.equal((await last.turns(1)).how, 'done', 'the answer that reaches it is there, and nothing is left to do');
  await last.agent.close();
});

test('a request that is stopped before its answer began is told as one whose cost nobody knows, and a command that is stopped is not', async () => {
  const chat = await openChat(start({ options: free, credits: { keyFile, budget: 5 } }));
  const isIn = Promise.withResolvers<void>();
  const goOn = Promise.withResolvers<void>();
  standIn.before = async () => { isIn.resolve(); await goOn.promise; };
  await chat.say('say: never');
  await isIn.promise;
  await chat.agent.stop();
  assert.equal((await chat.turns(1)).how, 'stopped');
  standIn.before = null;
  goOn.resolve();
  assert.deepEqual(chat.all('used').filter(({ cost }) => cost !== undefined).map(({ cut }) => cut), [true]);

  await chat.say('run: sleep 600');
  await chat.until('the command runs', () => chat.acts('running').length > 0);
  await chat.agent.stop();
  assert.equal((await chat.turns(2)).how, 'stopped');
  assert.equal(chat.all('used').findLast(({ cost }) => cost !== undefined)!.cut, undefined);
  await chat.agent.close();
});

test('a key that is not taken any more, and credits that are used up, each have a name', async () => {
  const chat = await openChat(start({ options: free, credits: { keyFile, budget: 5 } }));
  for (const [how, code, count] of [[401, 'authentication_failed', 1], ['empty', 'billing_error', 2]] as const) {
    standIn.fail(how, 5);
    await chat.say('say: nothing');
    assert.equal((await chat.turns(count)).error?.code, code);
    standIn.settled();
  }
  await chat.agent.close();
});
