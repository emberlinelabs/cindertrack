import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AskSchema, type Answer } from '../../../protocol/events.ts';
import { readAsk, type Known } from '../asks.ts';

const ids = { threadId: 't', turnId: 'u', itemId: 'i', startedAtMs: 1 };
function ask(method: string, params: object, known: Known = {}) {
  const read = readAsk({ method, params: { ...ids, ...params } }, known);
  assert.ok(read && 'ask' in read, 'it is for the person');
  assert.deepEqual(AskSchema.parse(read.ask), read.ask);
  return read;
}
function permission(method: string, params: object, known?: Known) {
  const read = ask(method, params, known);
  assert.ok(read.ask.kind === 'permission');
  const { fields, choices, act, reason, helper } = read.ask;
  return { act, reason, helper, choices, ids: choices.map(({ id }) => id), field: (name: string) => fields.find((one) => one.name === name)?.value, names: fields.map(({ name }) => name), press: (choiceId: string) => read.reply({ kind: 'choice', choiceId }), read };
}
const command = 'item/commandExecution/requestApproval';
const recorded = {
  kind: 'command', environmentId: 'local', reason: 'I must write', command: `/bin/zsh -lc 'echo x > a.txt'`, cwd: '/p', commandActions: [{ type: 'unknown', command: 'echo x > a.txt' }],
  proposedExecpolicyAmendment: ['/bin/zsh', '-lc', 'echo x > a.txt'],
  availableDecisions: ['accept', { acceptWithExecpolicyAmendment: { execpolicy_amendment: ['/bin/zsh', '-lc', 'echo x > a.txt'] } }, 'cancel'],
};

test('a command: whole, with where, why and that a yes takes it out of the sandbox', () => {
  const it = permission(command, recorded);
  assert.deepEqual(it.act, { kind: 'run', command: 'echo x > a.txt', folder: '/p' });
  assert.equal(it.reason, 'I must write');
  assert.equal(it.field('command'), recorded.command);
  assert.equal(it.field('cwd'), '/p');
  assert.match(it.field('sandbox')!, /without the sandbox/);
  assert.deepEqual(it.ids, ['accept', 'rule-1', 'decline', 'cancel']);
  assert.deepEqual(it.choices[1], { id: 'rule-1', allows: true, lasts: 'always', rule: `/bin/zsh -lc 'echo x > a.txt' …` });
  assert.deepEqual(it.press('accept'), { decision: 'accept' });
  assert.deepEqual(it.press('rule-1'), { decision: recorded.availableDecisions[1] });
  assert.deepEqual(it.press('decline'), { decision: 'decline' });
  assert.deepEqual(it.read.refusal, { result: { decision: 'cancel' } });
  assert.throws(() => it.press('something'), /no such choice/i);
  assert.throws(() => it.read.reply({ kind: 'plan', agreed: true }), /answer/i);
});

test('a rule that lasts says all it allows, and the beginning of one of several commands is offered as none', () => {
  const offered = (line: string, words: string[]) => permission(command, { ...recorded, command: `/bin/zsh -lc '${line}'`, availableDecisions: ['accept', 'acceptForSession', { acceptWithExecpolicyAmendment: { execpolicy_amendment: words } }, 'cancel'] }).choices.filter(({ allows, lasts }) => allows && lasts !== 'once').map(({ lasts, rule }) => [lasts, rule]);
  assert.deepEqual(offered('npm test -- a', ['npm', 'test']), [['chat', 'npm test -- a'], ['always', 'npm test …']]);
  assert.deepEqual(offered('mkdir a && echo b >> c', ['mkdir', 'a']), [['chat', 'mkdir a && echo b >> c']]);
});

test('every field Codex sent is there, also one nobody knows, and hidden characters are written out', () => {
  const it = permission(command, { ...recorded, teleport: { to: 'café' }, reason: 'fine\u202Etxt.exe\u0007', additionalPermissions: { network: { enabled: true }, fileSystem: { read: null, write: ['/a', '/b'], entries: [{ path: { type: 'glob_pattern', pattern: '*.env' }, access: 'deny' }, { path: { type: 'special', value: { kind: 'root' } }, access: 'read' }] } } });
  assert.equal(it.field('teleport.to'), 'café');
  assert.equal(it.reason, 'fine\\u{202e}txt.exe\\u{7}');
  assert.equal(it.field('additionalPermissions.network.enabled'), 'true');
  assert.equal(it.field('additionalPermissions.fileSystem.write'), '/a\n/b');
  assert.equal(it.field('additionalPermissions.fileSystem.entries'), 'deny *.env\nread root');
  assert.equal(it.field('sandbox'), undefined, 'it says what it wants');
  assert.ok(!it.names.some((name) => /threadId|itemId|turnId|startedAtMs|availableDecisions|^reason/.test(name)));
});

test('a host, input for a running program, and a command only a person may allow', () => {
  const net = permission(command, { kind: 'command', networkApprovalContext: { host: 'a.b', protocol: 'https' }, availableDecisions: ['accept', { applyNetworkPolicyAmendment: { network_policy_amendment: { host: 'a.b', action: 'deny' } } }, 'cancel'] });
  assert.deepEqual(net.act, { kind: 'fetch', address: 'https://a.b' });
  assert.deepEqual(net.choices[1], { id: 'rule-1', allows: false, lasts: 'always', rule: 'deny a.b' });
  const input = permission(command, { ...recorded, kind: 'writeStdin', command: 'y\n' });
  assert.deepEqual(input.act, { kind: 'other', name: 'writeStdin', input: { text: 'y\n', folder: '/p' } });
  const human = permission(command, { ...recorded, kind: 'humanCommand' });
  assert.deepEqual(human.ids, ['accept', 'decline']);
  assert.equal(permission(command, { kind: 'ritual', command: 'x' }).act.kind, 'other');
  assert.deepEqual(permission(command, { command: 'x' }).ids, ['accept', 'acceptForSession', 'decline', 'cancel']);
});

test('a change shows the files that came before, or says that Codex named none', () => {
  const act = { kind: 'change' as const, files: [{ path: '/x/out.txt', how: 'new' as const }] };
  const it = permission('item/fileChange/requestApproval', { reason: null, grantRoot: '/x' }, { act, verdict: 'denied', helper: 'reader' });
  assert.deepEqual(it.act, act);
  assert.equal(it.field('grantRoot'), '/x');
  assert.equal(it.field('judge'), 'denied');
  assert.equal(it.helper, 'reader');
  assert.deepEqual(it.choices.map(({ lasts }) => lasts), ['once', 'chat', 'once', 'turn']);
  assert.deepEqual(it.press('acceptForSession'), { decision: 'acceptForSession' });
  assert.match(permission('item/fileChange/requestApproval', {}).field('files')!, /did not say which files/);
});

test('more rights: exactly what was asked is granted, and a refusal grants nothing', () => {
  const it = permission('item/permissions/requestApproval', { environmentId: 'local', cwd: '/p', reason: 'need it', permissions: { network: { enabled: true }, fileSystem: { read: null, write: ['/z'] } } });
  assert.equal(it.field('permissions.fileSystem.write'), '/z');
  assert.deepEqual(it.press('turn'), { permissions: { network: { enabled: true }, fileSystem: { write: ['/z'] } }, scope: 'turn' });
  assert.deepEqual(it.press('session'), { permissions: { network: { enabled: true }, fileSystem: { write: ['/z'] } }, scope: 'session' });
  assert.deepEqual(it.press('decline'), { permissions: {}, scope: 'turn' });
});

test('questions, with own words; one left open is an error and never an empty answer; a secret is not written down', () => {
  const it = ask('item/tool/requestUserInput', { isBlocking: true, questions: [
    { id: 'q', header: 'Colour', question: 'Which?', isOther: true, isSecret: false, options: [{ label: 'Red', description: 'warm' }] },
    { id: 's', header: 'Key', question: 'Token?', isOther: false, isSecret: true, options: null },
  ] });
  assert.deepEqual(it.ask, { kind: 'question', questions: [
    { id: 'q', label: 'Colour', text: 'Which?', options: [{ id: 'Red', label: 'Red', note: 'warm' }], many: false, free: true },
    { id: 's', label: 'Key', text: 'Token?', options: [], many: false, free: true },
  ] });
  const answer: Answer = { kind: 'replies', replies: { q: { options: ['Red'], text: 'dark' }, s: { options: [], text: 'hunter2' } } };
  assert.deepEqual(it.reply(answer), { answers: { q: { answers: ['Red', 'dark'] }, s: { answers: ['hunter2'] } } });
  assert.ok(!JSON.stringify(it.shown(answer)).includes('hunter2'));
  assert.throws(() => it.reply({ kind: 'replies', replies: { q: { options: ['Red'] } } }), /Token/);
  assert.ok('error' in it.refusal);
});

test('leave to call a tool of an MCP server shows what goes into it', () => {
  const it = permission('mcpServer/elicitation/request', { serverName: 'other', mode: 'form', message: 'Allow?', requestedSchema: { type: 'object', properties: {} }, _meta: { codex_approval_kind: 'mcp_tool_call', persist: ['session', 'always'], tool_name: 'pay', tool_description: 'd', tool_params: { sum: 5 } } });
  assert.deepEqual(it.act, { kind: 'other', name: 'other.pay', input: { sum: 5 } });
  assert.deepEqual(it.choices.map(({ id, lasts }) => [id, lasts]), [['accept', 'once'], ['session', 'chat'], ['always', 'always'], ['decline', 'once'], ['cancel', 'turn']]);
  assert.equal(it.field('message'), 'Allow?');
  assert.deepEqual(it.press('accept'), { action: 'accept', content: {}, _meta: null });
  assert.deepEqual(it.press('session'), { action: 'accept', content: {}, _meta: { persist: 'session' } });
  assert.deepEqual(it.press('decline'), { action: 'decline', content: null, _meta: null });
});

test('a form of an MCP server becomes questions, and the answers get their types back', () => {
  const it = ask('mcpServer/elicitation/request', { serverName: 's', mode: 'form', message: 'Fill in', _meta: null, requestedSchema: { type: 'object', required: ['name'], properties: {
    name: { type: 'string', title: 'Name' }, age: { type: 'integer' }, ok: { type: 'boolean' }, size: { type: 'string', enum: ['s', 'm'], enumNames: ['Small', 'Middle'] }, tags: { type: 'array', items: { anyOf: [{ const: 'a', title: 'A' }] } },
  } } });
  assert.ok(it.ask.kind === 'question');
  assert.deepEqual(it.ask.questions.map(({ id, text, many, free, options }) => [id, text, many, free, options.map((option) => option.label)]), [
    ['name', 's: Fill in\nName', false, true, []], ['age', 'age', false, true, []], ['ok', 'ok', false, false, ['true', 'false']], ['size', 'size', false, false, ['Small', 'Middle']], ['tags', 'tags', true, false, ['A']],
  ]);
  const replies = { name: { options: [], text: 'Jo' }, age: { options: [], text: '7' }, ok: { options: ['false'] }, size: { options: ['m'] }, tags: { options: ['a'] } };
  assert.deepEqual(it.reply({ kind: 'replies', replies }), { action: 'accept', content: { name: 'Jo', age: 7, ok: false, size: 'm', tags: ['a'] }, _meta: null });
  assert.deepEqual(it.reply({ kind: 'replies', replies: { name: { options: [], text: 'Jo' } } }), { action: 'accept', content: { name: 'Jo' }, _meta: null });
  assert.throws(() => it.reply({ kind: 'replies', replies: {} }), /Name/);
  assert.throws(() => it.reply({ kind: 'replies', replies: { ...replies, age: { options: [], text: 'old' } } }), /number/);
  assert.deepEqual(it.refusal, { result: { action: 'cancel', content: null, _meta: null } });
});

test('an address to open, a form that cannot be drawn, and requests that are not for a person', () => {
  const url = permission('mcpServer/elicitation/request', { serverName: 's', mode: 'url', message: 'Sign in', url: 'https://a.b/c', elicitationId: 'e', _meta: null });
  assert.deepEqual(url.act, { kind: 'fetch', address: 'https://a.b/c' });
  assert.deepEqual(url.press('accept'), { action: 'accept', content: null, _meta: null });
  const strange = readAsk({ method: 'mcpServer/elicitation/request', params: { ...ids, serverName: 's', mode: 'openai/userVerification', title: 'Prove it', _meta: null } }, {});
  assert.deepEqual(strange, { undrawable: 's asked for something CinderTrack cannot show (openai/userVerification)', result: { action: 'cancel', content: null, _meta: null } });
  for (const method of ['item/tool/call', 'execCommandApproval', 'never/heard']) assert.equal(readAsk({ method, params: {} }, {}), null);
  assert.equal(readAsk({ method: command, params: 'nonsense' }, {}), null);
});
