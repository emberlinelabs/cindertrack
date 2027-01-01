import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { z } from 'zod';
import { newId } from '../../../protocol/ids.ts';
import { ActionSchema, type Action, type ClientFrame } from '../../../protocol/wire.ts';
import { uncalled } from './callers.ts';
import { fill, openTwo, until, type Side, type Two } from './two.ts';

// Both have some of everything, under names nobody else would use. Then each asks for all there is, by the other's ids and paths: no answer may
// hold one of these names. The list of what is asked comes from the core itself.

type Filled = Awaited<ReturnType<typeof fill>>;
let two: Two;
let guest: Awaited<ReturnType<Two['invite']>>;
let ofOwner: Filled;
let ofGuest: Filled;
let all: { lines: string[]; routes: { method: string; path: string; for: string }[] };

before(async () => {
  two = await openTwo();
  guest = await two.invite('Eve');
  ofOwner = await fill(two.owner, two.root, 'sesam');
  ofGuest = await fill(guest, path.join(guest.folder, 'work'), 'tulpe');
  all = JSON.parse(readFileSync(two.routesFile, 'utf8'));
});
after(() => two?.close());

/** Of a thing whose kind the address does not say, every id there is. */
function addressesOf(route: string, { ids, folder, file }: Filled): string[] {
  const kinds: [RegExp, string[]][] = [
    [/^\/api\/projects\//, [ids.project]], [/^\/api\/(chats|helpers|asides)\//, [ids.chat]], [/^\/api\/rounds\//, [ids.round]], [/^\/api\/goals\//, [ids.goal]],
    [/^\/api\/shells\//, [ids.shell]], [/^\/api\/devices\//, [ids.device]], [/^\/api\/keys\//, [ids.key]],
  ];
  const known = kinds.find(([form]) => form.test(route))?.[1] ?? Object.values(ids);
  const plain = (route.includes(':') ? known : ['']).map((id) => route.split('/').map((part) => (!part.startsWith(':') ? part : part === ':id' ? id : encodeURIComponent(path.basename(file)))).join('/'));
  const query = new URLSearchParams({ project: ids.project, chat: ids.chat, path: folder, file, search: 'e', text: 'sesam', words: 'tulpe', chatId: ids.chat, projectId: ids.project });
  return plain.flatMap((where) => [where, `${where}?${query}`, `${where}?${new URLSearchParams({ path: file })}`]);
}
const bodiesOf = ({ ids, folder, file }: Filled) => [
  {},
  { project: ids.project, projectId: ids.project, chat: ids.chat, chatId: ids.chat, path: file, folder, kind: 'folder', id: ids.chat, ids: [ids.project], file, name: 'x', do: 'name', set: {}, remove: [], title: 'x' },
  { kind: 'folder', path: folder }, { kind: 'new', parent: folder, name: 'x' }, { kind: 'clone', address: folder, parent: folder, name: 'x' }, { kind: 'clone', address: `file://${folder}`, parent: '~', name: newId() },
];

/** All that `asker` gets to hear of `other`. */
async function askAll(asker: Side, other: Filled, method?: 'GET'): Promise<string[]> {
  const heard: string[] = [];
  const named = new RegExp(other.word, 'i');
  // What ends the asker's own sign-in, or the whole core, is not asked with it.
  const isEnd = ({ method, path: where }: { method: string; path: string }) => ['DELETE /api/devices', 'POST /api/stop', 'POST /api/restart', 'POST /api/end'].includes(`${method} ${where}`);
  const wishes = all.routes.filter((route) => !isEnd(route) && (!method || route.method === method)).flatMap((route) =>
    addressesOf(route.path, other).flatMap((where) => (route.method === 'POST' ? bodiesOf(other) : [undefined]).map((body) => ({ method: route.method, where, body }))));
  assert.ok(wishes.length > 300, 'the core told its routes');
  const next = wishes.values();
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (const { method, where, body } of next) {
      const { status, text, headers } = await asker.ask(where, { method, body });
      // Words that say what was asked for are no news to who asked.
      const said = [where, decodeURIComponent(where), other.file, `file://${other.folder}`, other.folder].reduce((rest, own) => rest.replaceAll(own, '').replaceAll(JSON.stringify(own).slice(1, -1), ''), text + JSON.stringify([...headers]));
      if (named.test(said) || (status === 200 && where.includes(':'))) heard.push(`${method} ${where} ${body && 'with a body'} → ${status} ${said.slice(0, 200)}`);
    }
  }));
  return heard;
}

test('every route asked with the token of an invited person tells nothing of the owner', { timeout: 300_000 }, async () => {
  assert.deepEqual(await askAll(guest, ofOwner), []);
});

test('and the other way round: the owner sees a name and numbers, and nothing of theirs', { timeout: 300_000 }, async () => {
  assert.deepEqual(await askAll(two.owner, ofGuest), []);
  const [person] = await two.people();
  assert.deepEqual(Object.keys(person!).sort(), ['asks', 'devices', 'id', 'name', 'shared', 'since', 'state', 'terminal', 'working']);
});

test('the same questions, asked by whom it belongs to, do find it', { timeout: 300_000 }, async () => {
  const found = new Set((await askAll(guest, ofGuest, 'GET')).map((one) => one.split(' ')[1]!.split('?')[0]!.replaceAll(/\/[a-z0-9]{12}(?=\/|$)/g, '/:id')));
  for (const where of ['/api/projects', '/api/projects/:id/files/folder', '/api/projects/:id/git/changes', '/api/projects/:id/git/history', '/api/chats/:id/items', '/api/goals/:id', '/api/rounds', '/api/shells', '/api/keys', '/api/stats', '/api/settings/environment', '/api/find'])
    assert.ok(found.has(where), `${where} among ${[...found].join(' ')}`);
});

/** Something that fits the shape: ids of the other one wherever one can stand. */
function sampleOf(schema: z.core.$ZodType, name: string, { ids }: Filled): unknown {
  const { def } = schema._zod as unknown as { def: { type: string; [part: string]: any } };
  switch (def.type) {
    case 'object': return Object.fromEntries(Object.entries(def.shape as Record<string, z.core.$ZodType>).flatMap(([key, part]) => ((part._zod.def as { type: string }).type === 'optional' ? [] : [[key, sampleOf(part, key, { ids } as Filled)]])));
    case 'literal': return def.values[0];
    case 'enum': return Object.values(def.entries)[0];
    case 'nullable': return null;
    // Only `goals-land` takes none that is empty.
    case 'array': return name === 'goals' ? [1, 2].map(() => sampleOf(def.element, name, { ids } as Filled)) : [];
    case 'tuple': return def.items.map((one: z.core.$ZodType) => sampleOf(one, name, { ids } as Filled));
    case 'boolean': return true;
    case 'number': return 1;
    case 'string': return name === 'projectId' ? ids.project : name === 'goalId' ? ids.goal : name === 'surfaceId' ? ids.round : /^new/.test(name) ? newId() : name === 'text' || name === 'title' ? 'from somebody else' : ids.chat;
    case 'union': return sampleOf(def.options[0], name, { ids } as Filled);
    case 'record': return {};
    case 'default': case 'prefault': case 'pipe': return sampleOf(def.innerType ?? def.in, name, { ids } as Filled);
    default: return 'x';
  }
}

async function listenAll(asker: Side, other: Filled): Promise<string> {
  let heard = '';
  const open = (where: string) => {
    const socket = new WebSocket(two.address.replace('http', 'ws') + where, { headers: { authorization: `Bearer ${asker.token}` } });
    socket.on('message', (data) => (heard += data.toString()));
    socket.on('error', () => {});
    return socket;
  };
  const { ids } = other;
  const sockets = [];
  for (const line of all.lines) {
    for (const where of [line, `${line}/${ids.shell}`, `${line}?${new URLSearchParams({ chat: ids.chat, project: ids.project, id: ids.chat, shell: ids.shell, device: ids.device })}`]) {
      const socket = open(where);
      sockets.push(socket);
      socket.on('open', () => {
        socket.send(JSON.stringify(where.startsWith('/shells') ? { type: 'join', token: '', after: null } : { type: 'hello', token: '', visible: true }));
        for (const word of ['open', 'start', 'look', 'watch']) socket.send(JSON.stringify({ type: word, chatId: ids.chat, projectId: ids.project, id: ids.shell }));
      });
    }
  }
  const page = asker.page(ids.chat);
  await until('the page is in', () => page.of('lists').length > 0);
  const part = { projectId: ids.project, after: null };
  const frames: ClientFrame[] = [
    { type: 'visible', visible: true, chatId: ids.chat }, { type: 'row', chatId: ids.chat, itemId: 'x' }, { type: 'watch-surface', surfaceId: ids.round, on: true },
    { type: 'look', projectId: ids.project, chatId: ids.chat, paths: ['', '.git'] }, { type: 'lines', chats: [ids.chat], goals: [ids.goal], surfaces: [ids.round] },
    ...(['chats', 'away', 'goals', 'surfaces'] as const).map((of) => ({ type: 'older' as const, of, ...part })),
  ];
  for (const frame of frames) page.send(frame);
  for (const option of ActionSchema.options) {
    const sample = sampleOf(option, '', other) as Action;
    // No row of samples ends with a landing, and without one it would be refused for that.
    const action = ActionSchema.parse(sample.type === 'workflow' ? { ...sample, workflow: { id: 'w', name: 'x', uses: [], steps: [{ kind: 'land', id: 'z', how: null }] } } : sample) as Action;
    const did = await page.do(action);
    assert.ok(did.error || ['draft', 'seen'].includes(action.type), `${action.type} on what is somebody else's was done`);
  }
  for (const socket of [...sockets, page.socket]) socket.close();
  return heard + JSON.stringify(page.frames);
}

test('every live line and everything that can be done over it, by ids of somebody else: nothing is told, nothing is done', { timeout: 120_000 }, async () => {
  assert.ok(all.lines.includes('/live') && all.lines.includes('/shells'));
  assert.doesNotMatch(await listenAll(guest, ofOwner), /sesam/i);
  assert.doesNotMatch(await listenAll(two.owner, ofGuest), /tulpe/i);
  // And both still have what is theirs.
  for (const [side, its] of [[two.owner, ofOwner], [guest, ofGuest]] as const) {
    const page = side.page(its.ids.chat);
    await until(`${its.word} has its chat`, () => page.texts.includes(`${its.word} question`));
    assert.equal(page.chats.get(its.ids.chat)!.title, `${its.word} question`);
    page.socket.close();
  }
});

test('a key for programs opens the core of whoever made it', async () => {
  for (const [its, other] of [[ofOwner, ofGuest], [ofGuest, ofOwner]] as const) {
    const wish = (project: string) => two.ask('/api/v1/goals', { method: 'POST', token: its.secret, body: { project, wish: 'x' } });
    assert.equal((await wish(other.ids.project)).status, 404);
    assert.equal((await wish(path.basename(other.folder))).status, 404);
    assert.equal((await two.ask('/api/devices', { token: its.secret })).status, 401, 'and no other door');
  }
});

test('what comes with nobody\'s sign-in, or a made-up one, learns nothing', async () => {
  for (const token of [undefined, `${guest.id}.wrong`, 'aaaaaaaa.wrong', `ct_${guest.id}.wrong`]) assert.equal((await two.ask('/api/chats/x/items', { token })).status, 401, token);
  assert.equal((await two.ask(`/to/${guest.id}/api/devices`)).body.includes?.('Eve') ?? false, false);
  assert.equal((await two.ask(`/to/${guest.id}/mcp`, { method: 'POST', body: {} })).status, 401);
});

/** Those a reader of the code cannot see being called, and who calls them. A route that nobody needs is taken out, not written here. */
const calledElsewhere: Record<string, string> = {
  'GET /api/self': 'another core asks, when two computers are joined',
  'GET /api/surfaces/page/:ticket': 'the frame of a page an agent made opens the address it was given',
  'POST /api/browser/chats/:chat/windows/:window': 'the browser panel puts the id behind an address it keeps',
  'DELETE /api/browser/chats/:chat/windows/:window': 'the same',
  'DELETE /api/agents/cards/:name': 'the settings of an agent choose between this and `own`',
};
test('nothing was built without a door: every route is called by the app, `ct`, the desktop app, the command line or a documented script', () => {
  assert.deepEqual(uncalled(all.routes).sort(), Object.keys(calledElsewhere).sort());
});
