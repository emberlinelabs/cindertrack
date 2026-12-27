import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

import { idOf } from '../../adapters/brings.ts';
import { faultsIn } from '../../protocol/fault.ts';
import { newId } from '../../protocol/ids.ts';
import type { Brought } from '../../protocol/trust.ts';
import { Refused } from '../goals/states.ts';
import { readBindings, wordsOf, type Bound } from './bindings.ts';
import { mostBytes } from './data.ts';
import { endOf, inside } from './inside.ts';
import { isFields, pointerOf, put, type Data } from './pointers.ts';

const home = '.cindertrack/surfaces';
const goodName = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const fields = z.record(z.string(), z.unknown());

const NoteSchema = z.object({
  title: z.string().min(1),
  kind: z.enum(['drawing', 'page']),
  /** Whoever wrote the file says so; the frame around it shows it as that. */
  madeBy: z.string().regex(/^[\w.:-]{1,60}$/).catch('?'),
  /** Of a page. */
  height: z.number().optional(),
  waiting: z.array(z.string()).optional(),
  sources: fields.default({}),
  actions: fields.default({}),
  data: fields.default({}),
});

/** A surface as it lies in a project, in the form an agent writes it. */
export interface Saved extends z.infer<typeof NoteSchema> {
  /** The drawing as it was written, or the text of the page. */
  body: unknown;
}

const no = (text: string) => new Refused('surface-saved', text);

function folderOf(project: string, name: string): string {
  if (!goodName.test(name) || name.length > 60) throw no(`"${name.slice(0, 100)}" is no name for a folder: write it like-this, in small letters, digits and hyphens.`);
  return inside(project, path.join(home, name));
}

/** The name when a file an agent speaks of is a saved surface. */
export const savedName = (file: string): string | null => path.normalize(file).match(/^\.cindertrack\/surfaces\/([^/]+)(?:\/(?:surface\.json)?)?$/)?.[1] ?? null;

/** Sorted, so that a change of one thing is one line of difference. */
const text = (value: unknown) => `${JSON.stringify(value, (_, one) => (isFields(one) ? Object.fromEntries(Object.entries(one).sort(([a], [b]) => (a < b ? -1 : 1))) : one), 2)}\n`;

/** The words of a drawing keep their order: the first one says what a part is. */
const drawingText = (body: unknown) => `${JSON.stringify(body, null, 2)}\n`;

export function writeSaved(project: string, name: string, { body, ...note }: Saved, mayReplace: boolean): void {
  const folder = folderOf(project, name);
  if (existsSync(path.join(folder, 'surface.json')) && !mayReplace) throw no(`There is a surface "${name}" in this project already. Choose another name.`);
  mkdirSync(folder, { recursive: true });
  // Written beside and moved over, so that a link that lies there is replaced and not followed.
  const write = (file: string, content: string) => {
    const fresh = path.join(folder, `${file}.${newId()}`);
    writeFileSync(fresh, content, { flag: 'wx' });
    renameSync(fresh, path.join(folder, file));
  };
  const isPage = note.kind === 'page';
  write(isPage ? 'page.html' : 'drawing.json', isPage ? String(body) : drawingText(body));
  write('surface.json', text(note));
  rmSync(path.join(folder, isPage ? 'drawing.json' : 'page.html'), { force: true });
}

export function readSaved(project: string, name: string): Saved {
  const folder = folderOf(project, name);
  const read = (file: string): string => {
    const its = endOf(inside(project, path.join(folder, file)), mostBytes);
    if (!its) throw no(`There is no ${path.join(home, name, file)} in this project.`);
    if (!its.isWhole) throw no(`${path.join(home, name, file)} is larger than ${mostBytes / 1024 / 1024} MB.`);
    return its.text;
  };
  const parse = (file: string): unknown => {
    try {
      return JSON.parse(read(file));
    } catch (error) {
      if (error instanceof Refused) throw error;
      throw no(`${path.join(home, name, file)} is no JSON: ${(error as Error).message}`);
    }
  };
  const note = NoteSchema.safeParse(parse('surface.json'));
  if (!note.success) throw no(`${path.join(home, name, 'surface.json')} cannot be read: ${faultsIn(note.error).join('\n')}`);
  return { ...note.data, body: note.data.kind === 'page' ? pageOf(note.data, read('page.html')) : parse('drawing.json') };
}

const pageOf = ({ height, waiting }: { height?: number; waiting?: string[] }, body: string) => (height === undefined && waiting === undefined ? body : { ...(height && { height }), ...(waiting && { waiting }), body });

export function listSaved(project: string): { name: string; title: string; kind: string }[] {
  let names: string[] = [];
  try {
    names = readdirSync(inside(project, home)).filter((name) => goodName.test(name)).sort();
  } catch {
    // None yet.
  }
  return names.flatMap((name) => {
    try {
      const { title, kind } = readSaved(project, name);
      return [{ name, title, kind }];
    } catch {
      return [];
    }
  });
}

/** What the person agrees to when they agree to a binding of a saved surface. */
export const idOfBound = ({ label, does, path: at }: Bound): string => idOf('cindertrack', 'surface', at === null ? 'action' : 'source', label, does);

/** The commands behind the surfaces that come with a folder, and the goals their buttons would begin. */
export const surfacesBroughtBy = (project: string): Brought[] => listSaved(project).flatMap(({ name }) => {
  const { sources, actions } = readSaved(project, name);
  const bounds = [...readBindings('source', sources, project, []), ...readBindings('action', actions, project, [])].flatMap(([, bound]) => (bound ? [bound] : []));
  return bounds.flatMap((bound): Brought[] => {
    const runs = wordsOf(bound.does);
    return runs === null ? [] : [{ id: idOfBound(bound), kind: 'surface', agent: null, name: bound.label, runs, file: path.join(home, name, 'surface.json') }];
  });
});

/** Enough of the data to see what the surface shows: the beginning of each list, and nothing a person typed. */
export function sampleOf(data: Data, filled: string[]): Record<string, unknown> {
  const own = filled.reduce((left, path) => put(left, path, null).data, data);
  const cut = (value: unknown): unknown => {
    if (typeof value === 'string') return value.slice(0, 10_000);
    if (Array.isArray(value)) return value.slice(0, 100).map(cut);
    return isFields(value) ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, cut(one)])) : value;
  };
  return cut(own) as Record<string, unknown>;
}

export const asSet = (data: Record<string, unknown>): [string, unknown][] => Object.entries(data).map(([name, value]) => [name.startsWith('/') ? name : pointerOf([name]), value]);
