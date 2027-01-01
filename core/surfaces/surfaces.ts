import { isDeepStrictEqual } from 'node:util';

import { payerOf } from '../../protocol/accounts.ts';
import { newId } from '../../protocol/ids.ts';
import type { Binding, SurfaceLine } from '../../protocol/surfaces.ts';
import type { Answer } from '../agent-tools/tools.ts';
import { changes as changedFiles, look } from '../git/look.ts';
import type { SurfaceAction } from '../chats/act.ts';
import type { Files } from '../chats/files.ts';
import type { Goals } from '../goals/goals.ts';
import { Refused } from '../goals/states.ts';
import { refusedBy, type Judge, type Ruled } from '../permissions/judge.ts';
import { plain } from '../plain.ts';
import { withOneMonth } from '../plan.ts';
import { Refusal } from '../refusal.ts';
import type { Store } from '../store/open.ts';
import type { BindingRow, SurfaceRow, SurfaceVersion } from '../store/surfaces.ts';
import { actionsOf, type Place } from './actions.ts';
import { readBindings, settle, wordsOf, writeBindings, type Bound } from './bindings.ts';
import { dataOn, mostBytes } from './data.ts';
import { closeTail, soFar } from './growing.ts';
import { writesOf } from './writes.ts';
import { endOf, inside } from './inside.ts';
import { htmlOf, readPage, ticketsOf, type Page } from './page.ts';
import { picturesIn } from './pictures.ts';
import { isFields, pointerOf, read, type Data } from './pointers.ts';
import { lookInto, mend, readDrawing, toScreen } from './read.ts';
import { asSet, idOfBound, listSaved, readSaved, sampleOf, savedName, writeSaved } from './saved.ts';
import { screensOf, type Shown, type Viewer } from './screens.ts';
import { sourcesOf } from './sources.ts';
import { tellsOf, type ChatDoor } from './tells.ts';

export type { Viewer } from './screens.ts';

/** What surfaces need from the rest of the core. */
export interface Ports {
  store: Store;
  goals: Pick<Goals, 'lines'>;
  chats: ChatDoor & {
    /** A person pressed a button that begins a goal; what is wished for was agreed to word for word. */
    beginGoal(surface: SurfaceRow, wish: string): Promise<void>;
  };
  /** Where copies of pictures are kept, with the files of chats: a surface has a folder there like a chat. */
  files: Pick<Files, 'keep' | 'folderOf'>;
  /** The person's shell environment, with what was set for the project. */
  environment(of: { project: string; folder: string }): NodeJS.ProcessEnv;
  language(): string;
  now(): number;
  /** Left out: any folder. */
  mayOpen?(folder: string): boolean;
  /** What the person agreed to of what a project brings along, by its ids. */
  agreed?(projectId: string): string[];
  /** The rule of the person that speaks of a command this chat would have run. */
  ruleOn?: Judge['ruleOn'];
}

/** What a version is made of. A drawing is kept as it was written; `pictures` names the copy of each. */
interface Body {
  /** A page is a `Page`. */
  written: unknown;
  pictures: Record<string, string>;
  bindings: Bound[];
}
type Version = SurfaceVersion & { body: Body };

export type Surfaces = ReturnType<typeof createSurfaces>;

const mostFill = 1024 * 1024;
/** How often what is shown of goals, chats and Git is looked at again while they change. */
const statePause = 1000;
/** Not behind a fence: it goes into the project, which may lie outside of it. */
const mayWrite = ['edits', 'auto', 'free'];

/** Screens agents make: what agents, persons and the clock do with them. */
export function createSurfaces(ports: Ports) {
  const { store, chats, now } = ports;
  const rows = store.surfaces;
  const pictures = picturesIn(ports.files);
  const tickets = ticketsOf();
  const drawn = new Map<string, Shown>();
  /** What an agent is writing right now, for show only. Nothing of it is in the store. */
  const growing = new Map<string, { chatId: string; itemId: string; title: string; shown: Shown; data: Data; page: Page | null; toldAt: number }>();
  const growingListeners = new Set<(surfaceIds: string[]) => void>();
  const tellGrowing = (id: string) => { for (const listener of growingListeners) listener([id]); };

  const data = dataOn({ store, now, isWatched: (id) => screens.isWatched(id) });
  const actions = actionsOf({ store, environment: ports.environment, language: ports.language, now, beginGoal: (id, wish) => chats.beginGoal(rows.get(id)!, wish), fill, stateOf, changed: (id) => screens.note(id, { bindings: true }) });
  const sources = sourcesOf({
    actions,
    bindings: rows.bindings,
    surface: rows.get,
    place: (surface) => (isTakenBack(surface) ? null : placeOf(surface)),
    isLooked: (id) => screens.isLooked(id),
    isPutAway: ({ chatId }) => chatId !== null && store.chats.get(chatId)!.archivedAt !== null,
    now,
  });
  const screens = screensOf({
    shown,
    data: (id) => growing.get(id)?.data ?? data.get(id),
    bindings: bindingsOf,
    tickets,
    onLook: (id) => sources.tend(id),
    onRest(id) {
      drawn.delete(id);
      data.rest(id);
    },
  });
  const tells = tellsOf({ store, chats, now, look: (id) => partsOf(current(id)) });

  const versionOf = (id: string, version: number) => rows.version(id, version) as Version | null;
  const current = (id: string) => versionOf(id, rows.get(id)!.version)!;
  const partsOf = ({ kind, body }: Pick<Version, 'kind' | 'body'>) => (kind === 'drawing' ? lookInto(readDrawing(body.written)) : null);
  const isShut = (folder: string) => ports.mayOpen?.(folder) === false;
  const projectOf = (projectId: string) => store.projects.list().find(({ id }) => id === projectId)!;

  type Placed = Pick<SurfaceRow, 'id' | 'projectId' | 'chatId'>;
  /** A chat may work in a copy of the project: what it measures is there. */
  const folderOf = ({ projectId, chatId }: Placed) => (chatId === null ? projectOf(projectId).path : store.chats.get(chatId)!.folder);
  const isTakenBack = (surface: Placed) => [folderOf(surface), projectOf(surface.projectId).path].some(isShut);
  function insistGiven(surface: Placed): void {
    if (isTakenBack(surface)) throw new Refusal(403, 'outside', 'The project of this surface is not one you may open any more.');
  }
  function placeOf(surface: Placed): Place {
    insistGiven(surface);
    return { surfaceId: surface.id, projectId: surface.projectId, folder: folderOf(surface) };
  }

  function shown(id: string): Shown | null {
    const grown = growing.get(id);
    if (grown) return grown.shown;
    const surface = rows.get(id);
    if (!surface) return null;
    const known = drawn.get(id);
    if (known?.version === surface.version) return known;
    const { body, kind, version } = current(id);
    const its: Shown = { version, body: { kind: 'page' }, charts: [] };
    if (kind === 'drawing') {
      const drawing = readDrawing(body.written);
      its.body = { kind, parts: toScreen(drawing, (name) => addressOf(id, body.pictures, name)) };
      its.charts = lookInto(drawing).charts;
    } else its.body = asPage(body.written as Page);
    drawn.set(id, its);
    return its;
  }
  const addressOf = (id: string, kept: Body['pictures'], name: string) => (Object.hasOwn(kept, name) ? `/api/surfaces/${id}/files/${kept[name]}` : undefined);

  function bindingsOf(id: string): Binding[] {
    return rows.bindings(id).map(({ surfaceId: _, agreedAt: __, state, ...row }) => ({ ...row, state: actions.isRunning(id, row.id) ? 'running' : state }));
  }

  /** What a source found. */
  function fill(id: string, path: string, value: unknown): void {
    if (isDeepStrictEqual(read(data.get(id), path), value)) return;
    screens.note(id, { paths: data.set(id, [[path, value]]).changed });
  }

  /** Of the project, and of chats only this one and its helpers: what others talk about is nobody's business here. */
  async function stateOf({ surfaceId, projectId, folder }: Place, of: 'goals' | 'chats' | 'git' | 'plan'): Promise<unknown> {
    if (of === 'goals') return ports.goals.lines().filter((goal) => goal.projectId === projectId).map(({ id, title, state, round, used }) => ({ id, title, state, round, used }));
    if (of === 'git') {
      const its = await look(folder);
      return its ? { branch: its.branch, changed: (await changedFiles(folder)).map(({ path }) => path).slice(0, 500) } : {};
    }
    const lines = store.chats.lines();
    if (of === 'plan') {
      const chatId = rows.get(surfaceId)!.chatId;
      const mine = chatId === null ? undefined : lines.find(({ id }) => id === chatId);
      const adapters = new Set(lines.filter((chat) => chat.projectId === projectId).map(({ adapter }) => adapter));
      // Of an agent with several accounts only the one of this chat, without a word of others.
      const payer = (adapter: string) => (mine?.adapter === adapter ? payerOf(adapter, mine.options.account) : adapter);
      return [...adapters].flatMap((adapter) => withOneMonth(store.planReadings.newest(payer(adapter))).map(({ id, share, resetsAt }) => ({ adapter, meter: id, share, resetsAt })));
    }
    const family = new Set([rows.get(surfaceId)!.chatId]);
    for (const one of family) for (const { id, parentChatId } of lines) if (one !== null && parentChatId === one) family.add(id);
    return lines.filter(({ id }) => family.has(id)).map(({ id, title, adapter, state, since, parentChatId }) => ({ id, title, adapter, state, since, isHelper: parentChatId !== null }));
  }

  /** The rule that speaks of what runs without a press. A button is pressed by the person, and what they opened themselves (null) is theirs. */
  function ruleOf(byChat: string | null, { does, path }: Pick<Bound, 'does' | 'path'>): Ruled | null {
    const chat = byChat === null || path === null || does.type !== 'command' ? null : store.chats.get(byChat);
    return does.type === 'command' && chat ? (ports.ruleOn?.(chat, does.command) ?? null) : null;
  }
  const makerOf = (id: string) => current(id).byChat ?? rows.get(id)!.chatId;

  /** A rule that is younger than the yes to a source goes first: the source is refused, or asked about anew. */
  function heed(id: string): void {
    const by = makerOf(id);
    const stopped = rows.bindings(id).flatMap((row) => {
      const rule = ruleOf(by, row);
      const state = rule?.how === 'refuse' ? 'refused' : 'asked';
      if (!rule || row.state === state || row.state === 'refused' || (row.agreedAt ?? 0) > rule.at) return [];
      rows.changeBinding(id, row.id, { ...row, state, agreedAt: null });
      return [row.id];
    });
    if (stopped.length === 0) return;
    actions.stop(id, (row) => !stopped.includes(row.id));
    screens.note(id, { bindings: true });
  }

  /** A new version, or a new surface with its first one, with its bindings and data, all or nothing. */
  function commit(surface: Omit<SurfaceRow, 'version' | 'changedAt'> & { version: number }, body: Body, byChat: string | null, set: [string, unknown][], isNew: boolean): { version: number; kept: string[] } {
    const { id, title, kind, madeBy } = surface;
    if (JSON.stringify(body).length > mostBytes) throw new Refused('surface-size', `A surface can be ${mostBytes / 1024 / 1024} MB at most. Put what is many into the data, and less of it.`);
    const agreed = ports.agreed?.(surface.projectId) ?? [];
    // Nobody but its agent can say what stands on the buttons of a page, so there a yes for the project agrees to none.
    const agreedAt = (bound: Bound) => ((kind !== 'page' || bound.path !== null) && agreed.includes(idOfBound(bound)) && !ruleOf(byChat ?? surface.chatId, bound) ? now() : null);
    const bindings = settle(id, body.bindings, isNew ? [] : rows.bindings(id), !isNew && kind === 'page' && !isDeepStrictEqual(current(id).body.written, body.written), agreedAt);
    const version = surface.version + 1;
    const at = now();
    let filled = { changed: [] as string[], kept: [] as string[] };
    try {
      store.inOne(() => {
        if (isNew) rows.add({ ...surface, version, changedAt: at });
        else rows.change(id, { title, kind, madeBy, version, savedAs: surface.savedAs, changedAt: at });
        rows.addVersion({ surfaceId: id, version, title, kind, body, madeBy, byChat, at });
        rows.setBindings(id, bindings);
        filled = data.set(id, set);
        data.flush(id);
      });
    } catch (error) {
      data.forget(id);
      throw error;
    }
    actions.stop(id, (row) => bindings.some((one) => one.id === row.id && isDeepStrictEqual(one.does, row.does)));
    heed(id);
    screens.note(id, { body: true, bindings: true, paths: filled.changed });
    sources.tend(id);
    return { version, kept: filled.kept };
  }

  function boundsAfter(before: Bound[], changes: Map<string, Bound | null>): Bound[] {
    const all = new Map(before.map((one) => [one.id, one]));
    for (const [id, bound] of changes) {
      if (bound) all.set(id, bound);
      else all.delete(id);
    }
    return [...all.values()].map(({ id, label, does, path }) => ({ id, label, does, path }));
  }

  // ---- What agents call.

  function ofProject(id: unknown, projectId: string): SurfaceRow {
    const surface = typeof id === 'string' ? rows.get(id) : null;
    if (surface?.projectId !== projectId) throw new Refused('no-surface', `There is no surface ${JSON.stringify(id) ?? ''} in this project. Leave "surface" out to make a new one.`);
    return surface;
  }

  /** Agents of some providers write an object as text. */
  function fieldsOf(value: unknown, name: string): Record<string, unknown> {
    const its = parsed(value);
    if (its === undefined || its === null) return {};
    if (!isFields(its)) throw new Refused('surface-input', `"${name}" has to be an object.`);
    return its;
  }

  /** What an agent gave to show: at most one of three. */
  function contentOf(input: Record<string, unknown>, place: Place, project: string): Partial<Saved> & { savedAs?: string } {
    const given = ['drawing', 'page', 'file'].filter((name) => input[name] !== undefined);
    if (given.length > 1) throw new Refused('surface-input', `Give only one of ${given.join(' and ')}.`);
    if (input.drawing !== undefined) return { kind: 'drawing', body: parsed(input.drawing) };
    if (input.page !== undefined) return { kind: 'page', body: parsed(input.page) };
    if (input.file === undefined) return {};
    const file = textOf(input.file, 'file');
    const name = savedName(file);
    if (name) return { ...readSaved(project, name), savedAs: name };
    const kind = /\.json$/i.test(file) ? 'drawing' : /\.html?$/i.test(file) ? 'page' : null;
    if (!kind) throw new Refused('surface-input', '"file" is a page (.html), a drawing (.json) or a saved surface (.cindertrack/surfaces/<name>).');
    const its = endOf(inside(place.folder, file), mostBytes);
    if (!its) throw new Refused('surface-input', `There is no file "${file}".`);
    if (!its.isWhole) throw new Refused('surface-size', `"${file}" is larger than ${mostBytes / 1024 / 1024} MB.`);
    if (kind === 'page') return { kind, body: its.text };
    try {
      return { kind, body: JSON.parse(its.text) };
    } catch (error) {
      throw new Refused('surface-input', `"${file}" is no JSON: ${(error as Error).message}`);
    }
  }

  function putNow(chatId: string, goalId: string | null, input: Record<string, unknown>, grownId: string | undefined): Answer {
    const chat = store.chats.get(chatId)!;
    const before = input.surface === undefined ? null : ofProject(input.surface, chat.projectId);
    if (before && Object.values(input).filter((value) => value !== undefined).length === 1) return { ok: true, text: describe(before) };
    const id = before?.id ?? grownId ?? newId();
    const place = before ? placeOf(before) : { surfaceId: id, projectId: chat.projectId, folder: chat.folder };
    const project = projectOf(chat.projectId).path;
    const content = contentOf(input, { ...place, folder: chat.folder }, project);
    if (!before && !content.kind) throw new Refused('surface-input', 'A new surface needs one of drawing, page or file.');
    const title = plain(input.title === undefined ? (content.title ?? before?.title ?? '') : textOf(input.title, 'title'), 100);
    if (title === '') throw new Refused('surface-input', 'title is missing: a few words, in the language of the person.');

    const version = before && current(before.id);
    const faults: string[] = [];
    const changes = new Map([
      ...readBindings('source', { ...content.sources, ...fieldsOf(input.sources, 'sources') }, place.folder, faults),
      ...readBindings('action', { ...content.actions, ...fieldsOf(input.actions, 'actions') }, place.folder, faults),
    ]);
    const kind = content.kind ?? before!.kind;
    const old = version?.kind === kind ? version.body.written : null;
    let written = content.kind ? content.body : old;
    if (content.kind === 'drawing') written = mend(old, written);
    if (content.kind === 'page') {
      const page = readPage(written, old as Page | null);
      written = page.page;
      faults.push(...page.faults);
    }
    // What plain A2UI brings along comes first, so that the agent's own word on the data stands.
    const drawing = kind === 'drawing' ? readDrawing(written) : null;
    const parts = drawing && lookInto(drawing);
    const bindings = boundsAfter(version?.body.bindings ?? [], changes);
    const lost = parts?.runs.filter((run) => !bindings.some((bound) => bound.id === run)) ?? [];
    for (const run of lost) faults.push(`A button runs "${run}", but there is no such action or source; there ${bindings.length > 0 ? `are ${bindings.map((bound) => bound.id).join(', ')}` : 'are none'}.`);
    if (content.kind) faults.push(...(drawing?.faults ?? []));
    const set = [...(content.kind ? (drawing?.data ?? []) : []), ...asSet(content.data ?? {}), ...asSet(fieldsOf(input.data, 'data'))];
    const isNews = content.kind !== undefined || changes.size > 0 || title !== before?.title;

    let result = { version: before?.version ?? 0, kept: [] as string[] };
    if (isNews) {
      if (before) checkBase(before, chatId, input.base);
      const found = content.kind && parts ? pictures.keep(id, content.savedAs ? project : chat.folder, parts.pictures, version?.body.pictures) : { kept: content.kind ? {} : version!.body.pictures, faults: [] };
      faults.push(...found.faults);
      const surface = before ?? { id, projectId: chat.projectId, chatId, goalId, version: 0, pinned: false, savedAs: null, createdAt: now(), closedAt: null };
      result = commit(
        { ...surface, title, kind, madeBy: chat.adapter, savedAs: content.savedAs ?? surface.savedAs },
        { written, pictures: found.kept, bindings },
        chatId,
        set,
        !before,
      );
    } else if (set.length > 0) {
      const { changed, kept } = data.set(id, set);
      screens.note(id, { paths: changed });
      result.kept = kept;
    }
    if (input.save !== undefined) {
      if (!mayWrite.includes(chat.options.permission)) throw new Refused('surface-saved', 'You may not write files yourself, so the person has to save it.');
      save(id, textOf(input.save, 'save'));
    }
    if (input.close === true || input.close === 'true') close(id, true);

    const asked = rows.bindings(id).filter(({ state }) => state === 'asked').map(({ does }) => wordsOf(does));
    const ruled = rows.bindings(id).flatMap((row) => { const rule = row.state === 'refused' ? ruleOf(makerOf(id), row) : null; return rule?.how === 'refuse' ? [`${wordsOf(row.does)} does not run. ${refusedBy(rule.text)}`] : []; });
    const isClosed = rows.get(id)!.closedAt !== null && !input.close;
    const notes = [
      JSON.stringify({ surface: id, version: result.version }),
      faults.length > 0 &&
        `Shown, but this was left out:\n${faults.slice(0, mostFaults).map((fault) => `- ${fault}`).join('\n')}${faults.length > mostFaults ? `\nand ${faults.length - mostFaults} more` : ''}\nSend only these pieces again: surface_put with "surface" and "drawing": {"/its/place": piece}, or the source, action or field alone.`,
      asked.length > 0 && `The person is asked whether this may run: ${asked.join(' | ')}`,
      ...ruled,
      keptNote(result.kept),
      isClosed && closedNote,
    ];
    return { ok: faults.length === 0, text: notes.filter(Boolean).join('\n') };
  }

  /** What an agent is writing: the input of its `surface_put` as far as it has come. Undefined when nothing is to be shown of it. */
  function grow({ chatId, itemId }: { chatId: string; itemId: string }, text: string, known: string | undefined): string | undefined {
    const input = closeTail(text);
    // Which one it changes was only said after some of it had been written.
    if (known !== undefined && isFields(input) && input.surface !== undefined) return void endGrowing(known);
    try {
      const its = soFar(input);
      if (!its || !store.chats.get(chatId)) return known;
      const id = known ?? newId();
      const was = growing.get(id);
      const { page } = its;
      const drawing = page === null ? readDrawing(its.drawing) : null;
      const shown: Shown = {
        version: 0,
        body: drawing ? { kind: 'drawing', parts: { ...toScreen(drawing, () => undefined), hasRest: its.hasRest } } : { ...asPage(page!), isEmpty: its.isEmpty },
        charts: drawing ? lookInto(drawing).charts : [],
      };
      const now = { chatId, itemId, title: plain(its.title, 100), shown, data: its.data, page };
      // Most of what is written ends no piece, and then there is nothing to tell.
      if (was && isDeepStrictEqual({ ...now, toldAt: was.toldAt }, was)) return id;
      growing.set(id, { ...now, toldAt: Date.now() });
      if (was?.title !== now.title || was.shown.body.kind !== shown.body.kind) tellGrowing(id);
      screens.note(id, { body: true, paths: Object.keys(its.data).map((name) => pointerOf([name])) });
      return id;
    } catch (error) {
      // What is wrong in it its agent is told when the whole has come. Nothing that is only for show may take the core along.
      if (!(error instanceof Refused)) console.error('What is being written for a surface could not be shown:', error);
      return known;
    }
  }

  function endGrowing(id: string): void {
    if (growing.delete(id)) tellGrowing(id);
  }
  const writes = writesOf({ show: grow, end: endGrowing, pauseOf: (id) => (id !== undefined && growing.get(id)?.shown.body.kind === 'page' ? pagePause : growPause), mostLetters: mostBytes });

  /** The lines of surfaces that are written for the first time: they stand in the lists with the others, so that they can be opened. */
  function growingLines(): SurfaceLine[] {
    return [...growing].flatMap(([id, { chatId, itemId, title, shown: its, toldAt }]) => {
      const chat = store.chats.get(chatId);
      if (!chat) return [];
      return [{ id, projectId: chat.projectId, chatId, goalId: null, title, kind: its.body.kind, version: 1, madeBy: chat.adapter, pinned: false, savedAs: null, changedAt: toldAt, closedAt: null, beingMadeIn: itemId }];
    });
  }

  /** So that nobody writes over what another agent or the person did since. */
  function checkBase({ id, version, title }: SurfaceRow, chatId: string, given: unknown): void {
    const own = rows.versions(id).find(({ byChat }) => byChat === chatId)?.version ?? 0;
    const base = given === undefined ? own : Number(given);
    if (base === version) return;
    if (!(base < version)) throw new Refused('surface-base', `There is no version ${String(given)} of this surface; the last one is ${version}.`);
    const now = current(id);
    const old = versionOf(id, base);
    const who = now.byChat === null ? 'the person brought it back' : `made by ${now.madeBy}${now.byChat === chatId ? '' : ' in another chat'}`;
    const different = old ? `What is different from version ${base}:\n${differences(asText(old), asText(now))}` : `It is:\n${asText(now).slice(0, mostTold)}`;
    throw new Refused('surface-base', `Nothing was changed: version ${version} of "${title}" stands there now, ${who}. ${different}\nPut your change into that one and give "base": ${version}.`);
  }

  function describe({ id, version, closedAt }: SurfaceRow): string {
    const its = current(id);
    return [
      JSON.stringify({ surface: id, version, title: its.title, madeBy: its.madeBy }),
      asText(its).slice(0, mostTold * 5),
      `Its data has: ${Object.keys(data.get(id)).join(', ') || 'nothing'}`,
      closedAt !== null && closedNote,
    ].filter(Boolean).join('\n');
  }

  // ---- What a person does.

  function get(id: string): SurfaceRow {
    const surface = rows.get(id);
    if (!surface) throw new Refusal(404, 'not-found', 'There is no such surface.');
    return surface;
  }

  /** Whoever drew what stands there; if that chat is put away, the one it began in. */
  function agentOf({ id, chatId }: SurfaceRow): string {
    const makers = [current(id).byChat, rows.versions(id).find(({ byChat }) => byChat !== null)?.byChat, chatId].filter((one) => one !== null && one !== undefined);
    if (makers.length === 0) throw new Refusal(409, 'no-agent', 'No agent works on this surface yet. Ask one in a chat to go on with it.');
    const alive = makers.find((one) => store.chats.get(one)!.archivedAt === null);
    if (!alive) throw new Refusal(409, 'archived', 'The chat of this surface is archived. Bring it back first.');
    return alive;
  }

  function open(surface: SurfaceRow): SurfaceRow {
    if (surface.closedAt !== null) throw new Refusal(409, 'closed', 'This surface is closed.');
    return surface;
  }

  function close(id: string, closed: boolean): void {
    if (closed) tells.end(id, 'The person closed this surface, so nothing more comes from it.');
    rows.change(id, { closedAt: closed ? now() : null });
    if (closed) actions.stop(id);
    screens.note(id, { bindings: true });
    sources.tend(id);
  }

  function save(id: string, name: string): void {
    const surface = rows.get(id)!;
    const { body, kind, title, madeBy } = current(id);
    const saved = {
      title, kind, madeBy, body: kind === 'page' ? htmlOf(body.written as Page) : body.written, ...sizeOf(kind, body.written), sources: writeBindings(body.bindings, 'source'), actions: writeBindings(body.bindings, 'action'), data: sampleOf(data.get(id), data.filled(id)),
    };
    writeSaved(projectOf(placeOf(surface).projectId).path, name, saved, surface.savedAs === name);
    rows.change(id, { savedAs: name });
  }

  function agree(surface: SurfaceRow, { bindingId, command, every, agreed }: Extract<SurfaceAction, { type: 'surface-agree' }>): void {
    const { id } = surface;
    const all = rows.bindings(id);
    const binding = bindingIn(all, bindingId);
    const its = wordsOf(binding.does);
    if (its === null) throw new Refusal(409, 'nothing-asked', 'Nothing has to be agreed to here.');
    if (its !== command || (binding.does.type === 'command' ? binding.does.every : undefined) !== every) throw new Refusal(409, 'changed', 'The command was changed meanwhile. Read it again.');
    store.inOne(() => {
      // The same words under the same label, twice on one surface, are one question.
      for (const row of all) {
        if (!isDeepStrictEqual(row.does, binding.does) || (row.path === null) !== (binding.path === null) || (row.path === null && row.label !== binding.label)) continue;
        rows.changeBinding(id, row.id, { ...row, state: agreed ? 'resting' : 'refused', agreedAt: agreed ? now() : null });
      }
    });
    if (!agreed) {
      actions.stop(id, (row) => !isDeepStrictEqual(row.does, binding.does));
      const { byChat, version } = current(id);
      const isHeard = tells.end(id, `The person did not agree to this command, so it does not run: ${command}`);
      if (!isHeard && byChat !== null && store.chats.get(byChat)!.archivedAt === null) tells.add({ surfaceId: id, chatId: byChat, name: 'The person did not agree to', values: { command }, version });
    }
    screens.note(id, { bindings: true });
    sources.tend(id);
  }

  async function run(surface: SurfaceRow, bindingId: string): Promise<void> {
    const row = bindingIn(rows.bindings(surface.id), bindingId);
    if (row.state === 'asked' || row.state === 'refused') throw new Refusal(409, 'not-agreed', 'This was not agreed to yet.');
    const over = actions.begin(placeOf(surface), row);
    // A command may take minutes, and the surface shows how it goes.
    if (row.does.type !== 'command') await over;
  }

  async function carryOut(action: SurfaceAction): Promise<void> {
    if (action.type === 'surface-open') return openSaved(action);
    const surface = get(action.surfaceId);
    const { id } = surface;
    // What only puts it away or refuses may always be done.
    if (['surface-tell', 'surface-fill', 'surface-back'].includes(action.type)) insistGiven(surface);
    switch (action.type) {
      case 'surface-tell': {
        const name = plain(action.name, 200);
        if (name === '') throw new Refusal(400, 'not-understood', 'What was done has no name.');
        tells.add({ surfaceId: id, chatId: agentOf(open(surface)), name, values: action.values, version: action.version });
        return data.release(id, Object.keys(action.values));
      }
      case 'surface-fill': {
        if (JSON.stringify(action.set).length > mostFill) throw new Refusal(413, 'too-long', 'That is too long.');
        return screens.note(id, { paths: data.fill(id, Object.entries(action.set)) });
      }
      case 'surface-run':
        return run(open(surface), action.bindingId);
      case 'surface-agree':
        return agree(surface, action);
      case 'surface-pin':
        rows.change(id, { pinned: action.pinned });
        return sources.tend(id);
      case 'surface-close':
        return close(id, action.closed);
      case 'surface-back': {
        const old = versionOf(id, action.version);
        if (!old) throw new Refusal(404, 'not-found', 'This version is not kept any more.');
        if (old.version !== surface.version) commit({ ...surface, title: old.title, kind: old.kind, madeBy: old.madeBy }, old.body, null, [], false);
        return;
      }
      case 'surface-save':
        return save(id, action.name);
    }
  }

  function openSaved({ projectId, name, surfaceId: id }: Extract<SurfaceAction, { type: 'surface-open' }>): void {
    // The same press, sent again after the line was cut.
    if (rows.get(id)) return;
    const project = store.projects.list().find((one) => one.id === projectId);
    if (!project || isShut(project.path) || !/^[a-z0-9]{12}$/.test(id)) throw new Refusal(404, 'not-found', 'There is no such project.');
    const { body: written, sources: its, actions: theirs, title, kind, madeBy, data: sample } = readSaved(project.path, name);
    // What is wrong in it says so where it stands; no agent is there to be told.
    const { kept } = pictures.keep(id, project.path, kind === 'drawing' ? lookInto(readDrawing(written)).pictures : []);
    const changes = new Map([...readBindings('source', its, project.path, []), ...readBindings('action', theirs, project.path, [])]);
    const surface = { id, projectId, chatId: null, goalId: null, title: plain(title, 100) || name, kind, version: 0, madeBy, pinned: false, savedAs: name, createdAt: now(), closedAt: null };
    commit(surface, { written, pictures: kept, bindings: boundsAfter([], changes) }, null, asSet(sample), true);
  }

  // ---- What changes around them.

  let timer: NodeJS.Timeout | undefined;
  const touched = new Set<string>();
  const stop = store.onChange((change) => {
    if (change.chats.length + change.goals.length === 0) return;
    for (const id of change.chats) touched.add(id);
    timer ??= setTimeout(() => {
      timer = undefined;
      const ids = rows.idsOfChats([...touched]);
      touched.clear();
      for (const id of ids) sources.tend(id);
      sources.again();
      tells.again();
    }, statePause);
  });

  return {
    put: async (chatId: string, goalId: string | null, input: Record<string, unknown>): Promise<Answer> => putNow(chatId, goalId, input, input.surface === undefined ? writes.called(chatId, input) : undefined),
    /** What an agent tells. Of interest is what it writes, for adapters that tell it in pieces. */
    heard: writes.heard,
    growingLines,
    onGrowing(listener: (surfaceIds: string[]) => void): () => void {
      growingListeners.add(listener);
      return () => growingListeners.delete(listener);
    },
    async change(chatId: string, input: Record<string, unknown>): Promise<Answer> {
      const { id, closedAt } = ofProject(input.surface, store.chats.get(chatId)!.projectId);
      const set = asSet(fieldsOf(input.set, 'set'));
      if (set.length === 0) throw new Refused('surface-input', 'set is missing: an object with a value for each path, such as {"/rows/0/name": "x"}.');
      const { changed, kept } = data.set(id, set);
      screens.note(id, { paths: changed });
      return { ok: true, text: ['Done.', keptNote(kept), closedAt !== null && closedNote].filter(Boolean).join(' ') };
    },
    async wait(chatId: string, input: Record<string, unknown>, gone: AbortSignal): Promise<Answer> {
      const { id, closedAt } = ofProject(input.surface, store.chats.get(chatId)!.projectId);
      const seconds = input.for === undefined ? 300 : Number(input.for);
      if (!(seconds >= 0)) throw new Refused('surface-input', 'for has to be a number of seconds.');
      if (closedAt !== null) return { ok: false, text: closedNote };
      const did = await tells.wait(id, Math.min(seconds, 3600) * 1000, gone);
      return { ok: !did?.isOver, text: did?.text ?? `Nothing was done within ${seconds} seconds. What the person does later comes as a message.` };
    },

    /** An action of a person whose type begins with `surface-`. */
    async act(action: SurfaceAction): Promise<void> {
      try {
        await carryOut(action);
      } catch (error) {
        throw error instanceof Refused ? new Refusal(409, error.code, error.message) : error;
      }
    },
    /** The person has written a rule: sources that run now hear of it too. */
    heedRules(): void {
      for (const { id, closedAt } of rows.lines()) if (closedAt === null) heed(id), sources.tend(id);
    },
    /** The folder of this project was taken back: what works there for a surface ends, and `tend` begins nothing anew. */
    leaveProject(projectId: string): void {
      for (const one of rows.lines()) {
        if (one.projectId !== projectId) continue;
        actions.stop(one.id);
        screens.note(one.id, { bindings: true });
        sources.tend(one.id);
      }
    },
    /** What the live line needs of them. */
    watch: (viewer: Viewer, surfaceId: string, on: boolean) => screens.watch(viewer, surfaceId, on),
    look: (viewer: Viewer) => screens.look(viewer),
    leave: (viewer: Viewer) => screens.leave(viewer),

    /** What `routes.ts` answers with. */
    page(ticket: string, deviceId: string): { page: Page; isGrowing: boolean } | null {
      const its = tickets.read(ticket, deviceId);
      if (!its) return null;
      const grown = its.version === 0 ? growing.get(its.surfaceId)?.page : undefined;
      if (grown) return { page: grown, isGrowing: true };
      const version = versionOf(its.surfaceId, its.version);
      return version?.kind === 'page' ? { page: version.body.written as Page, isGrowing: false } : null;
    },
    picture(id: string, copy: string) {
      const surface = rows.get(id);
      return surface && !isTakenBack(surface) ? pictures.read(id, copy) : null;
    },
    versions(id: string) {
      insistGiven(get(id));
      return rows.versions(id).map(({ surfaceId: _, ...rest }) => rest);
    },
    saved(projectId: string) {
      const project = store.projects.list().find(({ id }) => id === projectId);
      if (!project || isShut(project.path)) throw new Refusal(404, 'not-found', 'There is no such project.');
      return listSaved(project.path);
    },

    /** Once the core has started and messages can go out. */
    begin(): void {
      tells.begin();
      for (const id of rows.withClock()) sources.tend(id);
    },
    /** Before the store is closed. Resolves when nothing that was started is left. */
    async close(): Promise<void> {
      stop();
      writes.close();
      clearTimeout(timer);
      sources.close();
      tells.close();
      screens.close();
      await actions.close();
      data.close();
    },
  };
}

type Saved = ReturnType<typeof readSaved>;

const mostTold = 4000;
const mostFaults = 10;
/** So often what is being written is shown anew: often enough to be seen growing, seldom enough for a phone. A page is loaded anew each time. */
const growPause = 250;
const pagePause = 1000;
const closedNote = 'The person closed this surface; it stays closed until they open it again.';
const keptNote = (kept: string[]) => kept.length > 0 && `The person typed in ${kept.join(', ')}: that stays as they left it.`;

function bindingIn(rows: BindingRow[], id: string): BindingRow {
  const row = rows.find((one) => one.id === id);
  if (!row) throw new Refusal(404, 'not-found', 'There is no such button or source on this surface any more.');
  return row;
}

/** A text that begins like JSON is JSON; cut off or mistyped it must not be shown as if it were words. */
function parsed(value: unknown): unknown {
  if (typeof value !== 'string' || !/^\s*(?:\{|\[\s*[[{"])/.test(value)) return value;
  try {
    return JSON.parse(value);
  } catch (error) {
    throw new Refused('surface-input', `This is no whole JSON: ${(error as Error).message}`);
  }
}

function textOf(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new Refused('surface-input', `"${name}" has to be a text.`);
  return value;
}

/** A version as its agent wrote it. */
function asText({ title, kind, body }: Version): string {
  const head = { title, sources: writeBindings(body.bindings, 'source'), actions: writeBindings(body.bindings, 'action') };
  return kind === 'page' ? `${JSON.stringify(head)}\n${htmlOf(body.written as Page)}` : JSON.stringify({ ...head, drawing: body.written }, null, 1);
}

/** Lines that are only in the one or only in the other, enough to see what was done. */
function differences(before: string, after: string): string {
  const [old, fresh] = [before.split('\n'), after.split('\n')];
  const [had, has] = [new Set(old), new Set(fresh)];
  const lines = [...old.filter((line) => !has.has(line)).map((line) => `- ${line}`), ...fresh.filter((line) => !had.has(line)).map((line) => `+ ${line}`)];
  return lines.length > 0 ? lines.join('\n').slice(0, mostTold) : '(only the order)';
}

function asPage(page: Page): Extract<Shown['body'], { kind: 'page' }> {
  return { kind: 'page', ...(typeof page !== 'string' && { ...(page.height && { height: page.height }), ...(page.waiting && { waiting: page.waiting }) }) };
}

const sizeOf = (kind: string, written: unknown) => (kind === 'page' ? (({ kind: _, ...rest }) => rest)(asPage(written as Page)) : {});
