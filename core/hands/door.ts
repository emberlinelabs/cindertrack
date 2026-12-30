import path from 'node:path';
import { z } from 'zod';
import type { Entry, Folder, Opened, SearchOver, TextHit } from '../../protocol/files.ts';
import { ProjectAddWishSchema } from '../../protocol/services.ts';
import { decode, encode } from '../files/encoding.ts';
import { bestOf, indexOf } from '../files/find.ts';
import { byName } from '../files/list.ts';
import { refusalOf } from '../files/places.ts';
import { attachment, typeOf } from '../files/read.ts';
import { check, type Answered, type Asked, type Route } from '../http.ts';
import { Refusal } from '../refusal.ts';
import type { Far, FarPlace } from './far.ts';
import { FarFault, largest } from './files.ts';
import { Away } from './reach.ts';

const PathSchema = z.object({ path: z.string() });
const FolderSchema = PathSchema.extend({ from: z.coerce.number().int().nonnegative().default(0), most: z.coerce.number().int().min(1).max(5000).default(2000) });
const FindSchema = z.object({ find: z.string().max(200) });
const PointSchema = z.object({ text: z.string().min(1).max(4096) });
const BytesSchema = PathSchema.extend({ download: z.string().optional(), version: z.string().optional() });
const SaveSchema = PathSchema.extend({ text: z.string(), encoding: z.enum(['utf-8', 'utf-8-bom', 'utf-16le', 'utf-16be']), hash: z.string().nullable() });
const OneSchema = PathSchema.extend({ from: z.string().optional(), side: z.enum(['old', 'new']).optional() });
const LinesSchema = PathSchema.extend({ first: z.coerce.number().int().min(1), last: z.coerce.number().int().min(1) });

const mostHits = 200;
/** What the editor holds. */
const largestText = 5 * 1024 * 1024;

type Answer = (place: FarPlace, asked: Asked) => Promise<Answered>;
const query = <T extends z.ZodType>(schema: T, { query }: Asked): z.infer<T> => check(schema, Object.fromEntries(query));
const megabytes = (bytes: number) => Math.floor(bytes / 1024 / 1024);

/** Why something over there was not done, as a page is told it. `name`: what it had asked for. */
export function refusalFrom(error: unknown, name: string, { machine }: { machine: string }): unknown {
  if (error instanceof Away) return new Refusal(502, 'machine-away', `${machine} is out of reach.`);
  if (!(error instanceof FarFault)) return error;
  const { why, real, message } = error;
  switch (why) {
    case 'missing':
    case 'no-project': return refusalOf({ code: 'ENOENT' }, name || machine);
    case 'denied':
    case 'theirs': return refusalOf({ code: 'EACCES' }, name || real);
    case 'folder': return refusalOf({ code: 'EISDIR' }, name);
    case 'exists': return refusalOf({ code: 'EEXIST' }, name);
    case 'no-file': return new Refusal(400, 'not-a-file', `${name} is not a file that can be opened.`);
    case 'no-folder': return new Refusal(400, 'not-a-folder', `${name} is not a folder.`);
    case 'outside': return new Refusal(403, 'outside', `${name} lies outside this project.`);
    case 'changed': return new Refusal(409, 'changed', `${name} was changed since it was read. Nothing was written.`);
    case 'too-large': return new Refusal(413, 'too-large', `That is over ${megabytes(largest)} MB.`);
    default: return new Refusal(409, 'failed', message);
  }
}

const inside = (folder: string, name: string) => (folder === '' || folder === '.' ? name : `${folder}/${name}`);

const answers: Record<string, Answer> = {
  'GET /api/projects/:id/files/folder': async ({ files }, asked) => {
    const { path: name, from, most } = query(FolderSchema, asked);
    const { entries } = await files.list(name || '.');
    const shown = entries.filter((one) => !['.git', '.svn', '.hg'].includes(one.name)).sort((a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder') || byName(a.name, b.name));
    const part = shown.slice(from, from + most).map((one): Entry => ({ name: one.name, path: inside(name, one.name), kind: one.closed ? 'other' : one.kind, ignored: false, link: one.link }));
    return { body: { path: name, count: shown.length, entries: part } satisfies Folder };
  },
  'GET /api/projects/:id/files/names': async ({ find }, asked) => ({ body: { hits: bestOf(await indexOf(await find.names('.')), query(FindSchema, asked).find), complete: true } }),
  'GET /api/projects/:id/files/texts': async ({ find }, asked) => {
    const { find: wanted } = query(FindSchema, asked);
    const ignoresCase = wanted === wanted.toLowerCase();
    const { hits, more } = await find.texts(wanted.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'), { ignoresCase, most: mostHits });
    const lines: (TextHit | SearchOver)[] = [...hits.map((hit) => ({ path: hit.path, line: hit.line, ...marked(hit.text, wanted, ignoresCase) })), { over: more ? 'many' : 'all', by: null }];
    return { headers: { 'content-type': 'application/x-ndjson' }, body: Buffer.from(lines.map((line) => `${JSON.stringify(line)}\n`).join('')) };
  },
  'GET /api/projects/:id/files/point': async ({ files, root }, asked) => {
    const { text } = query(PointSchema, asked);
    const [, name = text, line, column] = /^(.+?)(?:#L|:)(\d+)(?::(\d+)|-L?\d+)?$/s.exec(text) ?? [];
    const look = async (one: string, atLine?: string, atColumn?: string) => {
      const folder = path.posix.dirname(one);
      const { real, entries } = await files.list(folder);
      const its = path.posix.basename(one);
      const kind = ['.', '..'].includes(its) || one.endsWith('/') ? 'folder' : (entries.find((entry) => entry.name === its)?.kind ?? null);
      if (kind === null) throw new FarFault('missing', one);
      return { path: path.posix.relative(root, path.posix.join(real, its)), kind, outside: false, line: atLine ? Number(atLine) : null, column: atColumn ? Number(atColumn) : null };
    };
    return { body: await look(text).catch(() => look(name, line, column)) };
  },
  'GET /api/projects/:id/files/open': async ({ files }, asked) => {
    const { path: name } = query(PathSchema, asked);
    const { bytes, size, time, hash, real } = await files.read(name);
    const about = { path: name, outside: false, size, changedAt: time };
    const [media, type] = typeOf(real) ?? [];
    const read = size <= largestText ? decode(bytes) : null;
    const its = read && { ...read, mayWrite: read.encoding !== 'unknown', version: { time, size, hash } };
    // Only pictures come whole over the line; a film would not.
    const body: Opened = media === 'picture' && type ? { ...about, kind: media, type, source: type === 'image/svg+xml' ? its : null } : media || !its ? { ...about, kind: 'other' } : { ...about, kind: 'text', ...its, part: null };
    return { body };
  },
  'GET /api/projects/:id/files/bytes': async ({ files }, asked) => {
    const { path: name, download, version } = query(BytesSchema, asked);
    const { bytes, real } = await files.read(name);
    const [media, type] = typeOf(real) ?? [];
    const isShown = media === 'picture' && download === undefined;
    return {
      headers: {
        'content-type': (media === 'picture' && type) || 'application/octet-stream', 'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
        'cache-control': version === undefined ? 'private, no-cache' : 'private, max-age=31536000, immutable', ...(!isShown && { 'content-disposition': attachment(path.posix.basename(name)) }),
      },
      body: bytes,
    };
  },
  'GET /api/projects/:id/files/limits': async () => ({ body: { upload: 0, text: largestText } }),
  'POST /api/projects/:id/files/save': async ({ files }, { body }) => {
    const { path: name, text, encoding, hash } = check(SaveSchema, body);
    const { size, time, hash: now } = await files.write(name, encode(text, encoding), hash === null ? null : { hash });
    return { body: { version: { time, size, hash: now } } };
  },

  'GET /api/projects/:id/git/changes': async ({ git }) => {
    const changes = await git.changes();
    return { body: changes ? { state: 'here', ...changes, remote: null, defaultBase: null, behindBase: null, atWork: null } : { state: 'no-repository' } };
  },
  'GET /api/projects/:id/git/diff': async ({ git }, asked) => {
    const { path: name, from } = query(OneSchema, asked);
    return { body: { files: await git.diff(name, from), end: null } };
  },
  'GET /api/projects/:id/git/lines': async ({ files, git }, asked) => {
    const { path: name, first, last } = query(LinesSchema, asked);
    const { bytes } = await files.read(path.posix.join(await git.top(), name));
    return { body: { lines: String(bytes).split('\n').slice(first - 1, last) } };
  },
  'GET /api/projects/:id/git/picture': async ({ files, git }, asked) => {
    const { path: name, from, side } = query(OneSchema, asked);
    const [media, type] = typeOf(name) ?? [];
    if (media !== 'picture') throw new Refusal(404, 'not-found', 'There is no such picture.');
    const bytes = side === 'old' ? await git.before(from ?? name) : (await files.read(path.posix.join(await git.top(), name))).bytes;
    return { headers: { 'content-type': type! }, body: bytes };
  },
  'GET /api/projects/:id/git/work': async () => ({ body: { lines: null, request: null } }),
  'GET /api/projects/:id/ports': async () => ({ body: [] }),
};
/** Answered here as for any other project: what is kept in this core, and the agents, which work from this computer. */
const alsoHere = new Set([
  'POST /api/projects/order', 'POST /api/projects/:id', 'DELETE /api/projects/:id', 'POST /api/projects/:id/back', 'GET /api/projects/:id/surfaces', 'GET /api/projects/:id/trust',
  'GET /api/projects/:id/commands', 'POST /api/shells', 'GET /api/projects/:id/servers', 'GET /api/asides', 'POST /api/asides', 'POST /api/asides/:id/take', 'GET /api/agents', 'POST /api/agents/look-again', 'POST /api/agents/glance',
  'POST /api/agents/:id/start', 'GET /api/plan', 'GET /api/credits', 'GET /api/settings', 'POST /api/settings', 'GET /api/settings/skills/:id', 'POST /api/settings/skills/:id', 'GET /api/agent-files/habits', 'POST /api/agent-files/habits',
]);
const isHere = ({ path }: Route, name: string) => alsoHere.has(name) || path.startsWith('/api/chats/:id/') || path.startsWith('/api/agents/presets');

/**
 * What is asked about a computer that is reached over ssh alone, or about something on it. Null: it is answered here. Whatever is new is refused
 * until somebody has put it into one of the two lists: of the folder of such a project only an empty one lies here.
 */
export const handsDoor = (far: Far) => async (machine: { id: string; name: string }, route: Route, asked: Asked): Promise<Answered | null> => {
  const name = `${route.method} ${route.path}`;
  const about = asked.query.get('path') ?? (asked.body as { path?: string } | undefined)?.path ?? '';
  try {
    if (name === 'GET /api/folders') return { body: await far.folders(machine.id, asked.query.get('path')) };
    if (name === 'POST /api/projects') {
      const wish = check(ProjectAddWishSchema, asked.body);
      if (wish.kind !== 'folder') throw notThisWay(machine.name);
      return { body: { project: await far.add(machine.id, wish.path) } };
    }
    // Its own commands and skills read files of this computer.
    if (name === 'GET /api/agents/:id/commands') return { body: { commands: [] } };
    if (name === 'GET /api/projects/:id') return { body: await far.state(asked.params.id!) };
    const answer = answers[name];
    if (answer) return await answer(far.at(asked.params.id!), asked);
    if (!isHere(route, name)) throw notThisWay(machine.name);
    return null;
  } catch (error) {
    throw refusalFrom(error, about, { machine: machine.name });
  }
};
export const notThisWay = (machine: string) => new Refusal(409, 'over-ssh', `This does not work yet on ${machine}, which is reached over ssh alone.`);

/** A piece of a line with the hits in it. */
function marked(text: string, wanted: string, ignoresCase: boolean): Pick<TextHit, 'text' | 'marks' | 'column'> {
  const [line, word] = ignoresCase ? [text.toLowerCase(), wanted.toLowerCase()] : [text, wanted];
  const marks: TextHit['marks'] = [];
  for (let at = line.indexOf(word); at >= 0 && word !== ''; at = line.indexOf(word, at + word.length)) marks.push([at, at + word.length]);
  return { text, marks, column: (marks[0]?.[0] ?? 0) + 1 };
}
