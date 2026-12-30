import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Act, AgentEvent } from '../../protocol/events.ts';
import type { Done } from './tools.ts';

type Told = Extract<AgentEvent, { type: 'act' }>;
type Input = Record<string, unknown>;

/** Agents put our name before that of the tool, each in its way. */
const ours = /(?:^|cindertrack(?:__|\W+|_))(remote_(?:read|find|edit|write|run))$/;
const mostKept = 100;

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const isInput = (value: unknown): value is Input => typeof value === 'object' && value !== null && !Array.isArray(value);

/** What a call is about, as far as its own words say. */
function actIn(tool: string, input: Input): Act {
  const place = text(input.path);
  switch (tool) {
    case 'remote_run': return { kind: 'run', command: text(input.command), ...(input.folder ? { folder: text(input.folder) } : {}) };
    case 'remote_read': return { kind: 'read', path: place, ...(typeof input.offset === 'number' && { from: input.offset }) };
    case 'remote_find': return { kind: 'search', query: text(input.pattern) || text(input.glob), ...(place && { where: place }) };
    default: return { kind: 'change', files: [{ path: place, how: 'edit' }] };
  }
}

/** With whole paths: a page and the search know a file by one name alone, and take a short one for a file of this computer. */
function inFull(act: Act, root: string): Act {
  const whole = (place: string) => path.posix.resolve(root, place);
  switch (act.kind) {
    case 'run': return { ...act, folder: whole(act.folder ?? '.') };
    case 'read': return { ...act, path: whole(act.path) };
    case 'search': return act.where === undefined ? act : { ...act, where: whole(act.where) };
    case 'change': return { ...act, files: act.files.map((file) => ({ ...file, path: whole(file.path) })) };
    default: return act;
  }
}

/** Whether an agent that names none of our tools speaks of this act. */
function isSame(act: Act, told: Act): boolean {
  if (act.kind === 'run') return told.kind === 'run' && told.command === act.command;
  if (act.kind === 'read') return told.kind === 'read' && told.path === act.path;
  if (act.kind === 'search') return told.kind === 'search' && told.query === act.query;
  return act.kind === 'change' && told.kind === 'change' && told.files[0]?.path === act.files[0]?.path;
}

/**
 * The lines of a chat that works on another computer. Its agent tells of a call to one of our tools; the talk shows what that was over there: the command with its output and its code,
 * the change with the difference that was really made.
 */
export function handsRows(rootOf: (chatId: string) => string | null) {
  const known = new Map<string, { tool: string; input: unknown; done: Done }[]>();
  return {
    did(chatId: string, tool: string, input: unknown, done: Done): void {
      const its = known.get(chatId) ?? [];
      known.set(chatId, [...its.filter((one) => one.tool !== tool || !isDeepStrictEqual(one.input, input)), { tool, input, done }].slice(-mostKept));
    },
    asItWas(chatId: string, event: AgentEvent): AgentEvent {
      const root = rootOf(chatId);
      if (root === null) return event;
      // An agent that asks for a call itself, such as Claude where its own judge is unsure.
      if (event.type === 'ask' && event.ask.kind === 'permission' && event.ask.act.kind === 'other') {
        const [, tool] = ours.exec(event.ask.act.name) ?? [];
        return tool && isInput(event.ask.act.input) ? { ...event, ask: { ...event.ask, act: inFull(actIn(tool, event.ask.act.input), root) } } : event;
      }
      if (event.type !== 'act') return event;
      const { act, state, output } = event;
      const tool = act.kind === 'other' ? ours.exec(act.name)?.[1] : undefined;
      if (act.kind === 'other' && !tool) return event;
      const input = act.kind === 'other' && isInput(act.input) ? act.input : {};
      const its = known.get(chatId)?.findLast((one) => (tool ? one.tool === tool && isDeepStrictEqual(one.input, input) : isSame(inFull(one.done.act, root), inFull(act, root))));
      const was = inFull(its?.done.act ?? (tool ? actIn(tool, input) : act), root);
      return { ...event, act: was, ...(state !== 'running' && outputOf(was, its?.done, { state, output })) };
    },
    forget: (chatId: string): void => void known.delete(chatId),
  };
}

/** What was changed says it by its difference; only why it was not changed has to be read. */
function outputOf(act: Act, done: Done | undefined, { state, output }: Pick<Told, 'state' | 'output'>): Pick<Told, 'output'> {
  if (done?.output) return { output: { ...output, ...done.output } };
  if (act.kind === 'change' && state === 'ok') return { output: undefined };
  const [, code, rest] = /^Exit code (\d+) after \d+ s\.(?: It printed nothing\.|\n)?([\s\S]*)$/.exec(output?.text ?? '') ?? [];
  return code === undefined || act.kind !== 'run' ? {} : { output: { ...output, text: rest!, exitCode: Number(code) } };
}
