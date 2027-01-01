// One of several accounts with the real `claude`, before a stand-in for Anthropic. Two sign-ins that are good for nothing else tell who pays.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';

import type { StartInput } from '../../../protocol/commands.ts';
import { newId } from '../../../protocol/ids.ts';
import { accountIn, openOf } from '../../accounts.ts';
import type { LiveAgent } from '../../contract.ts';
import { fenceHere } from '../../fence.ts';
import { terminalBeside } from '../../testkit/beside.ts';
import { withOwnClosed } from '../account.ts';
import { wordsFor } from '../environment.ts';
import { claude } from '../index.ts';
import { fenceOf, gateOf, settingsFor } from '../settings.ts';
import { openChat, openWorld, type Of } from './world.ts';

const skip = process.platform === 'win32' && 'an agent has one account there';
// Who is signed in, Claude asks its maker about itself. It gets no further than to the stand-in.
after(() => { const { strayed } = world.standIn; strayed.splice(0, strayed.length, ...strayed.filter((one) => !/^(api\.anthropic|platform\.claude|downloads\.claude)\.(com|ai):443$/.test(one))); });
const world = await openWorld();
const own = path.join(world.home, '.claude');
const data = path.join(world.home, 'data');
const folder = path.join(data, 'accounts/claude/a1');
const { CLAUDE_CODE_OAUTH_TOKEN: _, CLAUDE_CONFIG_DIR: __, ...shell } = world.environment;
/** The shell of a person whose keys stand in it, too. */
const given = { ...shell, CLAUDE_CODE_OAUTH_TOKEN: 'of-the-shell' };
const put = (file: string, value: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value), { mode: 0o600 }); };
const signIn = (at: string, accessToken: string) => put(path.join(at, '.credentials.json'), { claudeAiOauth: { accessToken, refreshToken: accessToken, expiresAt: Date.now() + 86_400_000, scopes: ['user:inference', 'user:profile'], subscriptionType: 'max' } });
const bearers = (word: string) => [...new Set(world.standIn.asked.filter(({ body }) => JSON.stringify(body.messages).includes(word)).map(({ bearer, key }) => bearer ?? key))];

/** All that could make the accounts pay as one, in the settings they share. */
const contested = { env: { CLAUDE_CODE_OAUTH_TOKEN: 'of-the-settings', ANTHROPIC_API_KEY: 'key-of-the-settings', CLAUDE_CONFIG_DIR: path.join(world.home, 'third') }, apiKeyHelper: 'echo key-of-the-helper' };
const prepared = () => {
  signIn(own, 'of-the-person');
  put(path.join(own, 'settings.json'), contested);
  put(path.join(own, 'CLAUDE.md'), 'The tide turns at nine.\n@more.md\n');
  put(path.join(own, 'more.md'), 'The ferry waits for nobody.\n');
  const account = { ...given, ...accountIn('claude', folder, given) };
  signIn(folder, 'of-the-account');
  const closed = [{ folder: data, open: openOf('claude').map((name) => `accounts/claude/a1/${name}`), secrets: ['*.json', 'accounts/**'] }];
  return { account, closed };
};

test('a chat is paid by its account whatever the shared settings say, hears what the person wrote for all, and keeps its history apart', { skip }, async () => {
  const { account, closed } = prepared();
  const it = await openChat(world.start({ environment: account, closed }));
  try {
    const kept = path.join(folder, 'projects/notes/memory.md');
    put(kept, 'kept with this account');
    await it.say(`call: Read ${JSON.stringify({ file_path: kept })}\ncall: Read ${JSON.stringify({ file_path: path.join(folder, '.credentials.json') })}\nrun: mkdir low\nsay: of an account`);
    // Of a file outside the project it asks, as it always does; of what is closed it does not even ask.
    await it.agent.answer((await it.until('the question about the file', () => it.all('ask')[0])).askId, { kind: 'choice', choiceId: 'once' });
    const ask = await it.until('the question about the command', () => it.all('ask')[1]);
    const [own1, secret] = it.all('act').filter(({ act, state }) => act.kind === 'read' && state !== 'running');
    assert.deepEqual([own1?.state, secret?.state], ['ok', 'refused']);
    await it.agent.answer(ask.askId, { kind: 'choice', choiceId: 'always' });
    await it.turns(1);
  } finally {
    await it.agent.close();
  }
  assert.deepEqual(bearers('of an account'), ['of-the-account']);
  const heard = JSON.stringify(world.standIn.asked.at(-1)!.body);
  for (const words of ['The tide turns at nine.', 'The ferry waits for nobody.']) assert.ok(heard.includes(words), words);
  const { agentSession } = it.all('identity')[0]!;
  const sessions = (at: string) => (fs.existsSync(path.join(at, 'projects')) ? fs.readdirSync(path.join(at, 'projects'), { recursive: true }).map(String).filter((name) => name.includes(agentSession)) : []);
  assert.deepEqual([sessions(own).length, sessions(folder).length > 0, fs.existsSync(path.join(world.home, 'third'))], [0, true, false]);
  const { permissions, ...others } = JSON.parse(fs.readFileSync(path.join(own, 'settings.json'), 'utf8'));
  assert.ok(permissions.allow.some((rule: string) => rule.includes('mkdir')), 'what is always allowed is so for all accounts');
  assert.deepEqual(others, contested);
  assert.ok(fs.lstatSync(path.join(folder, 'settings.json')).isSymbolicLink());
});

test('behind a fence its commands read what their own account keeps, and nothing of another', { skip: skip || (fenceHere() === null && 'no fence here') }, async () => {
  const { account, closed } = prepared();
  put(path.join(own, 'settings.json'), {});
  const note = path.join(folder, 'projects/notes/memory.md');
  const other = path.join(data, 'accounts/claude/a2/.credentials.json');
  put(note, 'kept with this account');
  put(other, 'of another account');
  const cache = path.join(world.home, 'cache');
  fs.mkdirSync(path.join(cache, 'tmp'), { recursive: true });
  const project = path.join(world.home, 'fenced');
  fs.mkdirSync(project);
  const fence = { write: [project, cache], closed: [], hidden: [data], shown: [folder], cache };
  const it = await openChat(world.start({ environment: account, closed, folder: project, fence, options: { model: null, effort: null, permission: 'fenced', fast: false } }));
  try {
    // A path that is named is refused before: here the system has to hold it.
    fs.writeFileSync(path.join(project, 'look.sh'), `cat '${note}' > mine; cat '${other}' > theirs; cat '${path.join(own, '.credentials.json')}' > first; true\n`);
    await it.say('run: sh look.sh\nsay: fenced');
    await it.turns(1);
  } finally {
    await it.agent.close();
  }
  assert.deepEqual(['mine', 'theirs', 'first'].map((name) => fs.readFileSync(path.join(project, name), 'utf8')), ['kept with this account', '', '']);
});

test("the person's own sign-in is closed to a chat with another account in every mode, and nothing is so to one with their own", () => {
  const { account, closed } = prepared();
  const mine: StartInput = world.start({ environment: given, closed });
  assert.equal(withOwnClosed(mine), mine);
  assert.deepEqual(wordsFor(given), []);
  const start = withOwnClosed(world.start({ environment: account, closed }));
  const { options } = start;
  const gate = gateOf(start, { options, isInFence: () => false, isClosedTo: start.closed! });
  const at = (name: string) => path.join(own, name);
  assert.ok(gate('Read', { file_path: at('.credentials.json') }) && gate('Read', { file_path: path.join(world.home, '.claude.json') }));
  assert.equal(gate('Read', { file_path: at('CLAUDE.md') }), null, 'what is shared is not');
  const { deny } = settingsFor(start, { options, isBare: false, isClosedTo: start.closed, folder: world.home, given: account, more: false }).permissions!;
  assert.ok(deny!.includes(`Read(/${at('.credentials.json')})`));
  // On a Mac Claude's own fence holds this file too, so the test above says nothing of ours.
  const { fence } = withOwnClosed(world.start({ environment: account, closed, fence: { write: [], closed: [], hidden: [data], shown: [folder], cache: data } }));
  assert.deepEqual([fenceOf(fence)!.filesystem!.denyRead!.slice(0, 2), fence!.shown], [[data, at('.credentials.json')], [folder]]);
});

test('how an account stands is its own, and to sign it in and out names its folder where the settings name another', { skip }, async () => {
  const { account } = prepared();
  assert.equal((await claude.find(account)).signedIn, true);
  await claude.leaveAccount!(account);
  assert.equal((await claude.find(account)).signedIn, false);
  assert.ok(fs.existsSync(path.join(own, '.credentials.json')), "the person's own sign-in stays");
  assert.ok(claude.signInFor!(account).startsWith("claude --settings '{"));
  put(path.join(own, 'settings.json'), { model: 'opus' });
  assert.equal(claude.signInFor!(account), 'claude auth login');
});

test('its own program opens beside the chat with the account, without the welcome', { skip }, async () => {
  prepared();
  put(path.join(own, 'settings.json'), {});
  const start: StartInput = world.start({ scratch: fs.mkdtempSync(path.join(world.home, 'scratch-')) });
  put(path.join(world.home, '.claude.json'), { hasCompletedOnboarding: true, theme: 'dark', lastOnboardingVersion: '99.0.0', hasSeenAutoDefaultNotice: true, projects: { [start.folder]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } });
  start.environment = { ...given, ...accountIn('claude', folder, given) };
  const first = await openChat(start);
  await first.say('say: hello you');
  await first.turns(1);
  await first.agent.close();
  const terminal = terminalBeside(start.folder);
  const over: Of<'turn-over'>[] = [];
  let agent: LiveAgent | undefined;
  try {
    agent = await claude.open({ ...start, resume: { agentSession: first.all('identity')[0]!.agentSession, asNew: false }, inTerminal: true }, (event) => { if (event.type === 'turn-over') over.push(event); }, terminal.beside);
    await agent.send({ id: newId(), text: 'say: from the terminal', files: [] });
    for (const end = Date.now() + 15_000; over.length === 0; await new Promise((next) => setTimeout(next, 20))) assert.ok(Date.now() < end, terminal.text().slice(-800));
  } finally {
    await agent?.close();
  }
  assert.deepEqual(bearers('from the terminal'), ['of-the-account']);
});
