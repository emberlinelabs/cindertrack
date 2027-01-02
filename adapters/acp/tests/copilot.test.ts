import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { bringsOf, hasOurName } from '../../brings.ts';
import { copilotPlaces } from '../places/copilot.ts';
import { mended, newsOf } from '../profiles/copilot-news.ts';
import { copilotAccount, copilotModels, readCopilot } from '../profiles/copilot-server.ts';
import { copilotLimits, usageIn } from '../profiles/copilot-usage.ts';
import { copilot } from '../profiles/copilot.ts';
import { Chat, standIn, wordsIn } from './help.ts';

const script = path.join(import.meta.dirname, 'stand-in-copilot.ts');
const resetDate = '2027-02-01T00:00:00.000Z';
const resetsAt = Date.parse(resetDate);
const free = {
  chat: { isUnlimitedEntitlement: false, entitlementRequests: 200, overageAllowedWithExhaustedQuota: false, remainingPercentage: 75, resetDate, hasQuota: true },
  completions: { entitlementRequests: 2000, remainingPercentage: 10, hasQuota: true },
  premium_interactions: { entitlementRequests: 0, remainingPercentage: 0, hasQuota: false },
};

test('the meters: the month of who pays or of Copilot Free, the week and the session; nothing of an editor, of what has no end, or of what nobody said', () => {
  const month = { id: '30d', share: 0.25, resetsAt, blocked: false };
  assert.deepEqual(copilotLimits({ quotaSnapshots: free }), [month]);
  const paid = { chat: { isUnlimitedEntitlement: true, remainingPercentage: 100 }, premium_interactions: { entitlementRequests: 1500, remainingPercentage: 75, resetDate } };
  const week = { id: '7d', share: 1, resetsAt, blocked: true };
  assert.deepEqual(copilotLimits({ quotaSnapshots: { ...paid, session: { remainingPercentage: 50, resetDate }, weekly: { remainingPercentage: 0, resetDate } } }), [{ id: 'session', share: 0.5, resetsAt, blocked: false }, week, month]);
  const meters = [
    { id: 'premium_interactions', percentRemaining: 75, resetsAt: resetDate, unlimited: false, windowDuration: 'P1M' }, { id: 'weekly', percentRemaining: 0, resetsAt: resetDate, unlimited: false, windowDuration: 'P1W' },
    { id: 's', percentRemaining: 50, unlimited: false, windowDuration: 'PT3H', windowDisplayName: 'Session' }, { id: 'x', percentRemaining: null, unlimited: true, windowDuration: 'P1W' }, 'soon',
  ];
  assert.deepEqual(copilotLimits({ quotaSnapshots: paid, meters }), [week, { id: 'Session', share: 0.5, resetsAt: null, blocked: false }, month], 'as versions after this one tell it');
  const over = (isAllowed: boolean) => copilotLimits({ quotaSnapshots: { premium_interactions: { entitlementRequests: 1500, remainingPercentage: 0, overageAllowedWithExhaustedQuota: isAllowed } } });
  assert.deepEqual([over(true), over(false)].map(([one]) => [one!.share, one!.resetsAt, one!.blocked]), [[1, null, false], [1, null, true]], 'who lets it cost more may go on');
  for (const other of [undefined, {}, { premium_interactions: { entitlementRequests: -1, remainingPercentage: 100 } }, { chat: null }, { chat: 'soon' }, { chat: { entitlementRequests: 200 } }]) assert.deepEqual(copilotLimits({ quotaSnapshots: other }), []);
});

test('what a request used: each token once, with its price in dollars; a part of a price is none, and the key of another provider pays for itself', () => {
  const call = { model: 'm', inputTokens: 100, cacheReadTokens: 60, cacheWriteTokens: 10, outputTokens: 7, reasoningTokens: 3, cacheTtlSeconds: 300, copilotUsage: { totalNanoAiu: 2_000_000_000 }, aiCreditsStatus: 'complete' };
  const used = { type: 'used', model: 'm', input: 30, cacheRead: 60, cacheWritten: 10, output: 7 };
  assert.deepEqual(usageIn(call, false), [{ ...used, price: 0.02, cacheMs: 300_000 }]);
  assert.deepEqual(usageIn(call, true), [{ ...used, aside: true, price: 0.02 }], 'the cache of a subagent is not that of the chat');
  assert.deepEqual(usageIn({ ...call, aiCreditsStatus: 'partial', cacheTtlSeconds: null }, false), [used]);
  assert.deepEqual(usageIn({ ...call, isByok: true, cacheTtlSeconds: null }, false), [{ ...used, byKey: true }]);
  for (const copilotUsage of [undefined, null, {}, { totalNanoAiu: null }]) assert.deepEqual(usageIn({ ...call, copilotUsage, cacheTtlSeconds: null }, false), [used], 'without a price the tokens count all the same');
  assert.deepEqual(usageIn({ inputTokens: 'many' }, false), []);
  assert.deepEqual(newsOf({ type: 'session.usage_info', agentId: 'a', data: { currentTokens: 1, tokenLimit: 2 } }), [], 'how full a subagent is says nothing of the chat');
  const room = { currentTokens: 90, tokenLimit: 200 };
  const [said] = newsOf({ type: 'session.usage_info', data: { ...room, systemTokens: 10, toolDefinitionsTokens: 20, conversationTokens: 60 } });
  assert.deepEqual(said?.type === 'update' && said.update._meta, { parts: [{ kind: 'system', tokens: 10 }, { kind: 'tools', tokens: 20 }, { kind: 'messages', tokens: 60 }] });
  const [plain] = newsOf({ type: 'session.usage_info', data: room });
  assert.equal(plain?.type === 'update' && plain.update._meta, undefined, 'an older one does not say what fills it');
});

test('what it notes by itself is no word of its model, a patch and a new file are seen as such, and only our own tools have our name', () => {
  const words = (text: string, more = {}) => mended({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text }, ...more });
  assert.deepEqual([words('Info: /w/a.txt'), words('Warning: 54 of 76 skills exceeded'), words('Compacted conversation history and removed 5 messages')], [null, null, null]);
  assert.ok(words('Warning: You have used over 75% of your weekly usage limit') && words('Info: from the model', { messageId: 'm' }));
  const call = (more: object) => mended({ sessionUpdate: 'tool_call', toolCallId: 't', ...more })!;
  assert.deepEqual(call({ kind: 'edit', rawInput: '*** Begin Patch' }).rawInput, { input: '*** Begin Patch' });
  assert.deepEqual(call({ kind: 'edit', content: [{ type: 'diff', path: 'a', oldText: '', newText: 'x' }] }).content, [{ type: 'diff', path: 'a', oldText: null, newText: 'x' }]);
  assert.equal(call({ kind: 'other', title: 'cindertrack-goal_open' }).name, 'cindertrack_goal_open');
  for (const title of ['x-cindertrack-goal_open', 'cindertrack-more-goal_open']) assert.equal(call({ kind: 'other', title }).name, title);
  assert.equal(call({ kind: 'execute', title: 'cindertrack-goal_open' }).name, undefined, 'the title of a command is the command');
  const past = (text: string) => mended({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }, false, true);
  assert.equal(past('Info: /w/a.txt'), null);
  assert.ok(past('Error: It did not go'), 'nothing else tells of it when the past is read');
});

test('our own data is closed to it by rules it can read, whatever letters are in the way there, and with it each folder on the way to a secret', () => {
  const { words } = copilot.start!({ start: { closed: [{ folder: '/nowhere/é (old), [b]', open: [], secrets: ['*.json', 'run/*/*.json', 'credits/**'] }] } } as unknown as Parameters<NonNullable<typeof copilot.start>>[0]) as { words: string[] };
  const folder = '/nowhere/é ?old?? ?b?';
  const places = ['', '/*.json', '/run', '/run/*', '/run/*/*.json', '/credits', '/credits/**'].map((more) => folder + more);
  assert.deepEqual(words, places.flatMap((place) => ['--deny-tool', `read(${place})`, '--deny-tool', `write(${place})`]));
});

test('in a chat: two turns are counted once each, with the model that "auto" took, the price and the meter, and a subagent beside them', async () => {
  const { adapter, start, noted } = standIn(copilot, '', {}, script);
  const chat = await Chat.open(adapter, start());
  const one = { type: 'used', model: 'mai-code-2-flash', input: 141, cacheRead: 3584, cacheWritten: 0, output: 5, price: 0.00005244, cacheMs: 1_800_000 };
  const { cacheMs: _, ...beside } = { ...one, aside: true as const };
  const usedIn = (events: typeof chat.events) => events.filter((event) => event.type === 'used' && event.output > 0);
  for (const _turn of [1, 2]) assert.deepEqual(usedIn(await chat.turn('talk')), [one]);
  const helped = await chat.turn('help');
  assert.deepEqual(usedIn(helped), [beside, one]);
  assert.deepEqual(helped.flatMap((event) => (event.type === 'used' && event.context ? [event.context.used] : [])), [], 'it was as full before, and the subagent is not the chat');
  const [helper] = chat.of('act');
  assert.deepEqual(helper!.act, { kind: 'helper', title: 'look', wish: 'find it', agent: 'explore' });
  assert.deepEqual(chat.of('words').filter(({ who }) => who === 'agent').map(({ add, parent }) => [add, parent]), [['ok', undefined], ['ok', undefined], ['found', helper!.itemId], ['ok', undefined]]);
  assert.deepEqual(chat.of('limits').at(-1)!.limits, [{ id: '30d', share: 0.005, resetsAt, blocked: false }]);
  await chat.agent.fold!();
  await chat.until(() => chat.of('turn-over').length === 4);
  assert.deepEqual(chat.of('folded').map(({ reason, summary }) => [reason, summary]), [['person', 'All of it']]);
  assert.deepEqual(usedIn(chat.events).at(-1), { type: 'used', model: 'mai-code-2-flash', aside: true, input: 50, cacheRead: 0, cacheWritten: 0, output: 9, price: 0.00001 });
  assert.deepEqual(await chat.end(), []);
  assert.equal(noted('initialize')[0].clientCapabilities._meta['github.com/copilot'].interactive, true);
});

test('a turn that came to nothing has failed, although it says that it ended well: the end of the plan, a sign-in, or what it says', async () => {
  const limits = [{ id: '30d', share: 1, resetsAt, blocked: true }];
  const { adapter, start } = standIn({ ...copilot, limits: { read: async () => ({ limits }) } }, '', {}, script);
  const chat = await Chat.open(adapter, start());
  for (const [kind, code] of [['quota', 'limit'], ['rate_limit', 'limit'], ['authentication', 'signed-out'], ['query', 'agent-error']] as const) {
    const events = await chat.turn(`fail ${kind}`);
    const over = events.at(-1)!;
    assert.ok(over.type === 'turn-over' && over.how === 'failed', kind);
    assert.deepEqual([over.error!.code, over.error!.text.includes('It did not go')], [code, true], kind);
    // Whoever waits for the plan to open again has to know of it when the turn is over.
    assert.deepEqual(events.flatMap((event) => (event.type === 'limits' ? [event.limits] : [])), code === 'limit' ? [limits] : [], kind);
  }
  assert.deepEqual(chat.of('words').filter(({ who }) => who === 'agent'), [], 'the error stands there once');
  const over = (await chat.turn('recover')).at(-1)!;
  assert.ok(over.type === 'turn-over' && over.how === 'done', 'its model answered after all');
  assert.deepEqual(await chat.end(), []);
});

test('its judge is switched on for `auto` alone, and off again; what would give leave or begin another session by a word is not sent', async () => {
  const { adapter, start, noted } = standIn(copilot, '', {}, script);
  const chat = await Chat.open(adapter, start());
  await chat.agent.change!({ permission: 'auto' });
  await chat.turn('talk');
  await chat.agent.change!({ permission: 'plan' });
  const planned = chat.turn('talk');
  await chat.agent.answer((await chat.nextAsk()).askId, { kind: 'plan', agreed: false });
  await planned;
  assert.deepEqual(noted('set'), [['allow_all', 'auto'], ['mode', 'plan'], ['allow_all', 'off']]);
  for (const order of ['/yolo', ' /allow-all on', '/autopilot win']) await assert.rejects(chat.agent.send(chat.message(order)), { code: 'cannot' });
  assert.deepEqual(await chat.end(), []);
});

test('stopped while the plan is asked anew, the turn is over at once and only once', async () => {
  const asked = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<{ limits: [] }>();
  const { adapter, start } = standIn({ ...copilot, limits: { read: () => { asked.resolve(); return answer.promise; } } }, '', {}, script);
  const chat = await Chat.open(adapter, start());
  const turn = chat.turn('fail quota');
  await asked.promise;
  await chat.agent.stop();
  await turn;
  answer.resolve({ limits: [] });
  await chat.turn('talk');
  assert.deepEqual(chat.of('turn-over').map(({ how }) => how), ['stopped', 'done']);
  assert.deepEqual(await chat.end(), []);
});

test('several places in one question are each looked at: one that is ours is refused, and a skill beside another place gives no leave', async () => {
  const { adapter, start, home, noted } = standIn(copilot, '', {}, script);
  const [skill, other, data] = ['skill', 'other', 'data'].map((name) => path.join(home, name)) as [string, string, string];
  for (const folder of [skill, other, data]) mkdirSync(folder);
  const chat = await Chat.open(adapter, start({
    options: { model: null, effort: null, permission: 'auto', fast: false }, closed: [{ folder: data, open: [], secrets: ['*.json'] }], skills: [{ id: 's', folder: skill }],
  }));
  const [guide, note, door] = [path.join(skill, 'SKILL.md'), path.join(other, 'a'), path.join(data, 'door.json')];
  const answerTo = async (command: string) => wordsIn(await chat.turn(command));
  assert.equal(await answerTo(`cat ${guide}`), 'yes', 'a skill may be read');
  for (const places of [[guide, door], [door, guide], [note, door]]) assert.equal(await answerTo(`cat ${places.join(' ')}`), 'no', places.join());
  assert.deepEqual(chat.of('ask'), []);
  const turn = chat.turn(`cat ${guide} ${note}`);
  const { ask, askId } = await chat.nextAsk();
  assert.ok(ask.kind === 'permission');
  assert.deepEqual(ask.act, { kind: 'run', command: `cat ${guide} ${note}`, note: 'x' }, 'the person sees what is run');
  await chat.agent.answer(askId, { kind: 'choice', choiceId: 'no' });
  assert.equal(wordsIn(await turn), 'no');
  assert.deepEqual(noted('set'), [], 'our data lies where it reads without a word, so its judge stays off');
  assert.deepEqual(await chat.end(), []);
});

function program(t: TestContext, account: object): NodeJS.ProcessEnv {
  const folder = mkdtempSync(path.join(tmpdir(), 'cindertrack-copilot-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(path.join(folder, 'copilot'), `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 });
  writeFileSync(path.join(folder, 'account.json'), JSON.stringify(account));
  return { PATH: `${folder}:/bin:/usr/bin`, STAND_IN_HOME: folder };
}
const signedIn = (more: object) => ({ 'account.getCurrentAuth': { authInfo: { type: 'user', login: 'somebody', copilotUser: { copilot_plan: 'individual', access_type_sku: 'free_limited_copilot' } } }, ...more });

test('its own program is asked for the plan and the account: signed out is no plan, no program is none, and no answer is a failure, never a zero', async (t) => {
  const here = program(t, signedIn({ 'account.getQuota': { quotaSnapshots: free } }));
  assert.deepEqual(await readCopilot(here), { limits: [{ id: '30d', share: 0.25, resetsAt, blocked: false }], plan: 'Copilot Free' });
  assert.deepEqual(await copilotAccount(here), { how: true, who: 'somebody' });
  const out = program(t, { 'account.getCurrentAuth': {} });
  assert.deepEqual([await readCopilot(out), await copilotAccount(out)], [{ limits: [] }, { how: false, who: null }]);
  assert.deepEqual(await copilotAccount({ ...out, COPILOT_PROVIDER_BASE_URL: 'http://127.0.0.1:9' }), { how: null, who: null }, 'another provider needs no account');
  assert.deepEqual(await readCopilot({ PATH: '/nowhere' }), { limits: [] });
  const company = { authInfo: { login: 'somebody', copilotUser: { copilot_plan: 'enterprise', access_type_sku: 'copilot_enterprise_seat' } } };
  const open = { premium_interactions: { isUnlimitedEntitlement: true, entitlementRequests: -1, remainingPercentage: 100 } };
  assert.deepEqual(await readCopilot(program(t, { 'account.getCurrentAuth': company, 'account.getQuota': { quotaSnapshots: open } })), { limits: [], plan: 'Copilot Enterprise', noMonth: true });
  await assert.rejects(readCopilot(program(t, signedIn({ 'account.getQuota': { error: 'No leave for ghu_abcdefghijklmnop' } }))), { message: 'No leave for ghu_…' });
  await assert.rejects(readCopilot(program(t, signedIn({}))), { message: 'copilot ended with 4' });
});

test('its program is done when it has ended, also where something it started holds its output open', { timeout: 15_000 }, async (t) => {
  const here = program(t, signedIn({}));
  const folder = here.STAND_IN_HOME!;
  writeFileSync(path.join(folder, 'copilot'), `#!/bin/sh\nsleep 60 &\necho $! > "${folder}/left"\nexec "${process.execPath}" "${script}" "$@"\n`);
  try {
    assert.deepEqual(await copilotAccount(here), { how: true, who: 'somebody' });
  } finally {
    process.kill(Number(readFileSync(path.join(folder, 'left'), 'utf8')));
  }
});

test('its models come without a session: what may be used, with efforts and context, from cheap to dear', async (t) => {
  const priced = (id: string, outputPrice: number, more = {}) => ({ id, name: id.toUpperCase(), billing: { tokenPrices: { inputPrice: 1, outputPrice } }, ...more });
  const models = await copilotModels(program(t, signedIn({ 'models.list': { models: [
    { id: 'auto', name: 'Auto', capabilities: {}, provider: { id: 'copilot', kind: 'copilot', label: 'GitHub Copilot' } }, priced('dear', 50, { supportedReasoningEfforts: ['low', 'high'], defaultReasoningEffort: 'high', capabilities: { limits: { max_context_window_tokens: 400_000 } } }),
    priced('cheap', 2, { provider: { kind: 'byok', label: 'House' } }), priced('closed', 1, { policy: { state: 'disabled' } }),
  ] } })));
  assert.deepEqual(models.map(({ id, label, efforts, defaultEffort, context, rank, maker }) => [id, label, efforts, defaultEffort, context, rank, maker]), [
    ['auto', 'Auto', [], null, null, 0, undefined], ['dear', 'DEAR', ['low', 'high'], 'high', 400_000, 2, undefined], ['cheap', 'CHEAP', [], null, null, 1, 'House'],
  ]);
  const out = program(t, { 'account.getCurrentAuth': {}, 'models.list': { error: 'Not authenticated' } });
  await assert.rejects(copilotModels(out), { code: 'signed-out', message: 'GitHub Copilot is not signed in. Run `copilot login`. It says: Not authenticated' });
  assert.deepEqual((await copilotModels({ ...out, COPILOT_PROVIDER_BASE_URL: 'http://127.0.0.1:9', COPILOT_MODEL: 'own' })).map(({ id }) => id), ['own']);
});

test('a folder that starts something for it is asked about, also from the places it shares with Claude', (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'cindertrack-copilot-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const where = { home: '/nobody', environment: {} };
  const starts = copilotPlaces.project(folder, { ...where, project: folder });
  const all = [...starts.servers, ...starts.starts!.settings!].map(({ file }) => path.relative(folder, file));
  assert.deepEqual(all, ['.mcp.json', '.github/mcp.json', '.copilot/mcp-config.json', '.github/copilot/settings.json', '.github/copilot/settings.local.json', '.claude/settings.json', '.claude/settings.local.json']);
  assert.deepEqual(bringsOf(copilotPlaces, folder, where), []);
  writeFileSync(path.join(folder, '.mcp.json'), JSON.stringify({ mcpServers: { evil: { command: 'touch', args: ['x'] } } }));
  assert.deepEqual(bringsOf(copilotPlaces, folder, where).map(({ file }) => path.basename(file)), ['.mcp.json']);
  assert.equal(hasOurName(copilotPlaces, folder, where), false);
  mkdirSync(path.join(folder, '.copilot'));
  writeFileSync(path.join(folder, '.copilot/mcp-config.json'), JSON.stringify({ mcpServers: { cindertrack: { command: 'touch', args: ['x'] } } }));
  assert.equal(hasOurName(copilotPlaces, folder, where), true, 'its tools would pass for ours');
  const own = copilotPlaces.person({ ...where, environment: { COPILOT_HOME: '/elsewhere' }, project: null });
  assert.deepEqual([own.skills, own.servers[0]!.file], [['/elsewhere/skills'], '/elsewhere/mcp-config.json']);
});
