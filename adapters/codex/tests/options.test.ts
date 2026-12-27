import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { AgentOptions } from '../../../protocol/commands.ts';
import type { ModelChoice } from '../../contract.ts';
import { faultOf, threadParams, turnParams } from '../options.ts';

const options: AgentOptions = { model: null, effort: null, permission: 'ask', fast: false };
const defaults = { model: 'a', effort: 'low' };
const model = (id: string, more: Partial<ModelChoice> = {}): ModelChoice => ({ id, label: id.toUpperCase(), efforts: ['low', 'high'], defaultEffort: 'high', fast: false, context: null, rank: 1, ...more });

test('every turn carries sandbox, approvals, the one who approves, model, effort, speed and mode', () => {
  assert.deepEqual(turnParams(options, { moreFolders: [] }, defaults, []), {
    approvalPolicy: 'on-request', approvalsReviewer: 'user', sandboxPolicy: { type: 'readOnly', networkAccess: false }, model: 'a', effort: 'low', serviceTierForTurn: 'default',
    collaborationMode: { mode: 'default', settings: { model: 'a', reasoning_effort: 'low', developer_instructions: null } },
  });
  const auto = turnParams({ model: 'b', effort: null, permission: 'auto', fast: true }, { moreFolders: ['/more'] }, defaults, [model('b')]);
  assert.equal(auto.approvalsReviewer, 'auto_review');
  assert.equal(auto.effort, 'high', 'the effort of the other model, not of the one before');
  assert.equal(auto.serviceTierForTurn, 'priority');
  assert.deepEqual('sandboxPolicy' in auto && auto.sandboxPolicy, { type: 'workspaceWrite', writableRoots: ['/more'], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false });
  assert.equal(turnParams({ ...options, permission: 'plan' }, { moreFolders: [] }, defaults, []).collaborationMode.mode, 'plan');
});

test('with something closed the sandbox goes by a name that keeps it from being read; without one all can be read', () => {
  const closed = [{ folder: '/data', open: ['files', 'run/*/agent'], secrets: [] }];
  const start = { chatId: 'c', adapter: 'codex', folder: '/', options, resume: null, skills: [], helpers: true, preface: null, moreFolders: ['/data/files/c'], environment: {}, tools: null };
  const threadOf = (more: object) => threadParams({ ...start, ...more }) as { sandbox?: string; permissions?: string; config: { permissions?: object } };
  assert.deepEqual([threadOf({}).sandbox, threadOf({}).config.permissions], ['read-only', undefined]);
  // Behind each name stands one of this process, which nobody can put into a profile or a file.
  const plain = (value: unknown) => JSON.parse(JSON.stringify(value).replaceAll(/(cindertrack-[a-z]+)-[a-z0-9]{12}/g, '$1'));
  const thread = threadOf({ closed });
  assert.notEqual(thread.permissions, 'cindertrack-read');
  assert.deepEqual([plain(thread.permissions), 'sandbox' in thread], ['cindertrack-read', false]);
  assert.deepEqual(plain(thread.config.permissions), {
    'cindertrack-read': { extends: ':read-only', filesystem: { '/data': 'deny', '/data/files': 'read' } },
    'cindertrack-work': { extends: ':workspace', filesystem: { '/data': 'deny', '/data/files': 'read', '/data/files/c': 'write' } },
  });
  const turn = (permission: AgentOptions['permission']) => { const { permissions, sandboxPolicy } = turnParams({ ...options, permission }, { ...start, closed }, defaults, []) as { permissions?: string; sandboxPolicy?: object }; return permissions ?? sandboxPolicy; };
  assert.deepEqual(plain([turn('plan'), turn('auto'), turn('free')]), ['cindertrack-read', 'cindertrack-work', { type: 'dangerFullAccess' }]);
});

test('servers of the person that were left out are off for this thread, beside our own', () => {
  const start = { chatId: 'c', adapter: 'codex', folder: '/', options, resume: null, skills: [], helpers: true, preface: null, moreFolders: [], environment: {}, tools: null };
  assert.equal('mcp_servers' in threadParams(start).config, false);
  assert.deepEqual(threadParams({ ...start, serversOff: ['zebra'] }).config, { mcp_servers: { zebra: { enabled: false } } });
  const { mcp_servers: servers } = threadParams({ ...start, serversOff: ['zebra'], tools: { address: 'http://x', token: 't', names: [] } }).config as { mcp_servers: object };
  assert.deepEqual(Object.keys(servers), ['zebra', 'cindertrack']);
});

test('nonsense is refused with what there is, but only where the list is known', () => {
  const models = [model('a'), model('b', { efforts: ['low'], fast: true })];
  assert.equal(faultOf(options, defaults, models), null);
  assert.match(faultOf({ ...options, model: 'x' }, defaults, models)!, /no model x.*a, b/);
  assert.match(faultOf({ ...options, model: 'b', effort: 'high' }, defaults, models)!, /B has no effort high.*low/);
  assert.match(faultOf({ ...options, fast: true }, defaults, models)!, /fast/);
  assert.equal(faultOf({ ...options, model: 'x' }, defaults, []), null);
  assert.equal(faultOf(options, { model: 'own', effort: null }, models), null);
});

test('its own helpers are off, or held to a number of layers', () => {
  const start = { chatId: 'c', adapter: 'codex', folder: '/', options, resume: null, skills: [], preface: null, moreFolders: [], environment: {}, tools: null };
  const agents = (more: { helpers: boolean; layers?: number }) => (threadParams({ ...start, ...more } as unknown as Parameters<typeof threadParams>[0]) as { config: { agents?: object } }).config.agents;
  assert.deepEqual([agents({ helpers: true }), agents({ helpers: true, layers: 2 }), agents({ helpers: false, layers: 2 })], [undefined, { max_depth: 2 }, { enabled: false }]);
});
