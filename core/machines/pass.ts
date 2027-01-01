import type { IncomingHttpHeaders, OutgoingHttpHeaders } from 'node:http';
import { pipeline, Transform } from 'node:stream';
import { farId, idThere, machineOf } from '../../protocol/machines.ts';
import type { Answered, Asked, Route } from '../http.ts';
import { Refusal } from '../refusal.ts';
import { farGoal, farProject } from './far-lists.ts';
import type { FarMachine } from './machine.ts';

/** Puts our ids into an answer that holds some. `any` because it is another computer's word: a shape that does not fit is a refusal. */
type Mark = (machine: string, body: any) => unknown;
const shell = (machine: string, one: any) => ({ ...one, id: farId(machine, one.id), projectId: one.projectId && farId(machine, one.projectId), ...(one.chatId && { chatId: farId(machine, one.chatId) }) });
const aside = (machine: string, one: any) => ({ ...one, id: farId(machine, one.id), projectId: farId(machine, one.projectId) });
const ofChat = (machine: string, one: any) => (one ? { ...one, chatId: one.chatId && farId(machine, one.chatId) } : one);

/**
 * All that may be asked of another machine through this one, by the path of the route; the rest is refused. Not here, on purpose: devices, codes and
 * its machines (no way in for others, no chain), what keeps the secrets of its agents, its browser and simulator, what rings, and what is reckoned over
 * all of it. A route that is new is refused until somebody has put it here.
 */
const mayPass = new Map<string, Mark | null>([
  ['GET /api/chats/:id/items', null],
  ['GET /api/chats/:id/find', null],
  ['GET /api/chats/:id/whole/:item', null],
  ['GET /api/chats/:id/background/:background', null],
  ['GET /api/chats/:id/undo/:message', null],
  ['GET /api/chats/:id/undone', null],
  ['POST /api/chats/:id/issue', null],
  ['GET /api/chats/:id/session', null],
  ['GET /api/chats/:id/goals', null],
  ['GET /api/chats/:id/workflow', null],
  ['POST /api/chats/:id/files', null],
  ['GET /api/chats/:id/files/:name', null],
  ['POST /api/chats/:id/mention', null],
  ['GET /api/asides', (machine, { asides }) => ({ asides: asides.map((one: unknown) => aside(machine, one)) })],
  ['POST /api/asides', null],
  ['POST /api/asides/:id/take', aside],
  ['GET /api/chats/:id/helpers', (machine, { helpers }) => ({ helpers: helpers.map((one: any) => ({ ...one, id: farId(machine, one.id) })) })],
  ['POST /api/chats/:id/helpers/stop', null],
  ['POST /api/helpers/:id/go-on', null],
  ['POST /api/helpers/:id/remove-folder', null],
  ['GET /api/chats/:id/terminal', (machine, body) => ({ shell: body.shell && shell(machine, body.shell) })],
  ['GET /api/surfaces/:id/versions', null],
  ['GET /api/surfaces/:id/files/:name', null],
  ['GET /api/goals/:id', (machine, goal) => ({ ...farGoal(machine, goal), proofs: goal.proofs.map((one: unknown) => ofChat(machine, one)), turns: goal.turns.map((one: unknown) => ofChat(machine, one)) })],
  ['GET /api/goals/:id/changes', null],
  ['GET /api/projects/:id', null],
  // Its list comes by the line.
  ['POST /api/projects/order', () => ({})],
  ['POST /api/projects/:id', (machine, { project }) => ({ project: farProject(machine, project) })],
  ['DELETE /api/projects/:id', null],
  ['POST /api/projects/:id/back', (machine, { project }) => ({ project: farProject(machine, project) })],
  ['POST /api/projects/:id/take-in', (machine, { chatId }) => ({ chatId: farId(machine, chatId) })],
  ['GET /api/projects/:id/surfaces', null],
  ['GET /api/projects/:id/git/changes', (machine, body) => (body.files ? { ...body, files: body.files.map((file: any) => (file.by ? { ...file, by: file.by.map((one: unknown) => ofChat(machine, one)) } : file)) } : body)],
  ['GET /api/projects/:id/git/worktrees', (machine, { worktrees }) => ({ worktrees: worktrees.map((tree: any) => ({ ...tree, chats: tree.chats.map((one: any) => ({ ...one, id: farId(machine, one.id) })) })) })],
  ['GET /api/projects/:id/git/writers', (machine, body) => ({ ...body, writers: body.writers.map((one: unknown) => ofChat(machine, one)) })],
  ['GET /api/projects/:id/ports', null],
  ['POST /api/projects/:id/ports/stop', null],
  ['GET /api/projects/:id/commands', null],
  // The machine asks for itself: a yes counts where the folder is.
  ['GET /api/projects/:id/trust', null],
  ['POST /api/projects/:id/trust', null],
  ['POST /api/projects', (machine, { project, clone }) => ({ ...(project && { project: farProject(machine, project) }), ...(clone && { clone: { ...clone, projectId: clone.projectId && farId(machine, clone.projectId) } }) })],
  ['GET /api/folders', null],
  ['GET /api/shells', (machine, shells) => shells.map((one: unknown) => shell(machine, one))],
  ['POST /api/shells', shell],
  ['POST /api/shells/:id', null],
  ['POST /api/shells/:id/again', shell],
  ['DELETE /api/shells/:id', null],
  ['GET /api/agents', null],
  ['POST /api/agents/look-again', null],
  ['POST /api/agents/glance', null],
  ['POST /api/agents/:id/sign-in', shell],
  ['POST /api/agents/:id/install', shell],
  ['GET /api/agents/:id/commands', null],
  ['POST /api/agents/:id/start', null],
  ['GET /api/settings', null],
  ['POST /api/settings', null],
  ['GET /api/settings/skills/:id', null],
  ['POST /api/settings/skills/:id', null],
  ['GET /api/settings/servers', null],
  ['POST /api/settings/servers', null],
  ['GET /api/plan', (machine, { agents }) => {
    const its = (one: any) => ({ ...one, held: one.held.map((chat: unknown) => ofChat(machine, chat)) });
    return { agents: agents.map((agent: any) => ({ ...its(agent), ...(agent.accounts && { accounts: agent.accounts.map(its) }) })) };
  }],
]);
/** All below them. The files of its agents show no secret of theirs, and who was let in there may already write them there. */
const folders = ['/api/projects/:id/files/', '/api/projects/:id/git/', '/api/agent-files/'];

const sentOn = ['content-type', 'content-length', 'range', 'if-range', 'if-none-match'] as const;
const comesBack = ['content-type', 'content-length', 'content-disposition', 'content-range', 'accept-ranges', 'cache-control', 'etag'] as const;
const mostJson = 48 * 1024 * 1024;

const some = (names: readonly string[], headers: IncomingHttpHeaders): Record<string, string> =>
  Object.fromEntries(names.flatMap((name) => (typeof headers[name] === 'string' ? [[name, headers[name]]] : [])));

/** Where an id can stand in what is asked. Nothing else is read or changed: the text of a file may look like one. */
const namesOfIds = new Set(['id', 'chat', 'chatId', 'project', 'projectId', 'goalId']);
const idsIn = ({ params, query, body }: Pick<Asked, 'params' | 'query' | 'body'>): string[] =>
  [...Object.entries(params).map(([name, value]) => [name, decoded(value)]), ...query, ...(isRecord(body) ? Object.entries(body) : [])]
    .flatMap(([name, value]) => (namesOfIds.has(name as string) && typeof value === 'string' ? [value] : []));
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * For the door, after it has found the route and before it runs it. Null: this is asked of this computer. `named`: the machine of an address
 * under `/api/machines/<id>/`, for what has no id to tell by, such as a folder to choose. `byHand`: answers for one on which no CinderTrack is.
 */
export function passOn(find: (id: string) => FarMachine | null, byHand: (machine: { id: string; name: string }, route: Route, asked: Asked) => Promise<Answered | null>) {
  return async (route: Route, asked: Asked, named: string | null): Promise<Answered | null> => {
    const machines = new Set([...(named === null ? [] : [named]), ...idsIn(asked).flatMap((id) => machineOf(id) ?? [])]);
    if (machines.size === 0) return null;
    const name = `${route.method} ${route.path}`;
    // The bell for those chats hangs here.
    if (named === null && route.path.startsWith('/api/push')) return null;
    const machine = machines.size === 1 ? find([...machines][0]!) : null;
    if (!machine) throw new Refusal(404, 'not-found', 'There is no such machine.');
    if (machine.kept.way === 'ssh') return byHand({ id: machine.id, name: machine.kept.name }, route, asked);
    const isInFolder = folders.some((one) => route.path.startsWith(one));
    if (route.for !== 'device' || (!mayPass.has(name) && !isInFolder)) throw new Refusal(403, 'not-from-here', `${machine.kept.name} does this only on its own page.`);

    const where = route.path.split('/').map((part) => (part.startsWith(':') ? encodeURIComponent(idThere(decoded(asked.params[part.slice(1)]!))) : part)).join('/');
    // `..` as a name would lead to another address over there.
    if (where.split('/').some((part) => part === '..' || part === '.')) throw new Refusal(404, 'not-found', 'There is nothing at this address.');
    const query = new URLSearchParams([...asked.query].filter(([key]) => key !== 'ticket').map(([key, value]) => [key, namesOfIds.has(key) ? idThere(value) : value]));
    const isSignIn = name === 'POST /api/agents/:id/sign-in';
    const isStream = route.takes === 'stream';
    // Whoever signs an agent in there sits here.
    const json = isSignIn ? { ...(there(asked.body) as object | undefined), away: true } : there(asked.body);
    const body = isStream ? asked.sent : json === undefined ? undefined : Buffer.from(JSON.stringify(json));
    const headers = { ...some(sentOn, asked.headers), ...(Buffer.isBuffer(body) && { 'content-type': 'application/json', 'content-length': body.length }) };
    const answer = await machine.send(route.method, `${where}${query.size > 0 ? `?${query}` : ''}`, { headers, body, signal: asked.gone });

    const status = answer.statusCode!;
    // Its door knows us no more. That is no word about the device that asks here.
    if (status === 401) throw (answer.destroy(), new Refusal(502, 'machine-signed-out', `${machine.kept.name} has signed this computer out.`));
    if (name === 'DELETE /api/shells/:id' && status < 400) machine.signIns.over(idThere(decoded(asked.params.id!)));
    const isJson = answer.headers['content-type']?.startsWith('application/json') ?? false;
    const mark = mayPass.get(name) ?? null;
    if (status >= 400 || (mark && status === 200)) {
      const said = isJson ? await machine.jsonOf(answer) : (answer.destroy(), null);
      if (status >= 400) return { status, body: { error: errorIn(said) } };
      try {
        const marked = mark!(machine.id, said);
        // Some sign in by a command one finishes by hand: a terminal over there that belongs to no project is for that.
        if (isSignIn || (name === 'POST /api/shells' && isRecord(asked.body) && asked.body.projectId === null)) machine.signIns.begin((said as { id: string }).id);
        return { body: marked };
      } catch {
        throw new Refusal(502, 'machine-nonsense', `${machine.kept.name} gave an answer this CinderTrack does not understand.`);
      }
    }
    if (![200, 206, 304].includes(status)) throw (answer.destroy(), new Refusal(502, 'machine-nonsense', `${machine.kept.name} answered ${status}.`));
    const guard = answer.headers['content-type'] === 'application/pdf' ? "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'" : "sandbox; default-src 'none'; style-src 'unsafe-inline'";
    // Whatever it calls itself, it is never a page of ours.
    const back: OutgoingHttpHeaders = { ...some(comesBack, answer.headers), 'content-security-policy': guard };
    // What a page reads whole has an end; a file goes through as it comes, however long.
    return { status, headers: back, body: isJson ? pipeline(answer, noMoreThan(mostJson), () => {}) : answer };
  };
}

const there = (body: unknown): unknown =>
  isRecord(body) ? Object.fromEntries(Object.entries(body).map(([key, value]) => [key, namesOfIds.has(key) && typeof value === 'string' ? idThere(value) : value])) : body;

function errorIn(said: unknown): Record<string, unknown> {
  const error = (said as { error?: unknown } | null)?.error as Record<string, unknown> | undefined;
  return typeof error?.code === 'string' && typeof error.text === 'string' ? error : { code: 'failed', text: 'The machine could not do this and did not say why.' };
}

function noMoreThan(most: number): Transform {
  let bytes = 0;
  return new Transform({
    transform(piece: Buffer, _, next) {
      bytes += piece.length;
      next(bytes > most ? new Error('A machine said more at once than a page can take') : null, piece);
    },
  });
}
