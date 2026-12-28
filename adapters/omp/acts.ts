import type { Act, FileChange } from '../../protocol/events.ts';
import { actOf as actOfPi, cutDiff, type Desk } from '../pi/acts.ts';
import { placeOf } from '../pi/judge.ts';

/** What OMP's tools do, in the words of the protocol; where they are as those of Pi, `pi/acts.ts` says it. */

type Input = Record<string, any>;
const isText = (value: unknown): value is string => typeof value === 'string';

export function actOf(tool: string, input: unknown, desk: Desk): Act {
  // What is left out it may write as null.
  const { i: note, ...given } = Object.fromEntries(Object.entries((input && typeof input === 'object' ? input : {}) as Input).filter(([, value]) => value !== null)) as Input;
  const place = (value: string) => placeOf(value, desk.folder, desk.home) ?? value;
  if (tool === 'bash' && isText(given.command)) return { kind: 'run', command: given.command, ...(isText(note) && { note }) };
  if (tool === 'read' && isText(given.path)) {
    if (/^https?:\/\//.test(given.path)) return { kind: 'fetch', address: given.path };
    const [, file, from, to] = /^(.+?):(\d+)(?:-(\d+))?$/.exec(given.path) ?? [];
    return file ? { kind: 'read', path: place(file), from: Number(from), ...(to && { to: Number(to) }) } : actOfPi(tool, given, desk);
  }
  if (tool === 'edit' && isText(given.input)) {
    const files = placesIn(given.input);
    if (files.length > 0) return { kind: 'change', files: files.map((file) => ({ path: place(file), how: 'edit' })) };
  }
  if (tool === 'edit' && isText(given.old_string)) return actOfPi(tool, { path: given.path, edits: [{ oldText: given.old_string, newText: given.new_string }] }, desk);
  const query = tool === 'glob' ? (given.path ?? given.pattern) : tool === 'web_search' || tool === 'find' ? given.query : undefined;
  if (isText(query)) return { kind: 'search', query, ...(tool === 'find' && isText(given.path) && { where: place(given.path) }) };
  // An address such as `agent://…` is no file.
  const act: Act = tool === 'write' && /^\w+:\/\//.test(given.path) ? { kind: 'other', name: tool, input: given } : actOfPi(tool, given, desk);
  // `i` is OMP's own word on why it calls a tool; for the tool of a server it is a field like any other.
  return act.kind === 'other' ? { ...act, input: tool.startsWith('mcp__') && note !== undefined ? { i: note, ...given } : given } : act;
}

/**
 * The files a patch is about, in the forms OMP writes one: `@@:open <path>`, `[<path>#<mark>]`, or `*** Update File: <path>`. As in OMP the first header
 * says which it is: further down the others are text. shortcut: not `# <path>` of its mode "magic", in which another model writes the text, until
 * somebody works with it; such a patch is always asked about.
 */
export function placesIn(patch: string): string[] {
  const forms = [/^@@:open (.+)$/gm, /^\[(.+?)(?:#[^\]#]*)?\][ \t]*$/gm, /^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm];
  const [found = []] = forms.map((form) => [...patch.matchAll(form)]).filter(([first]) => first).sort(([one], [other]) => one!.index - other!.index);
  return [...new Set(found.map(([, file]) => file!.trim()))];
}

/** The act once OMP has done it: its result says what became of which file. */
export function actDone(act: Act, result: unknown): Act {
  const details: Input = (result as Input | null)?.details ?? {};
  const all: Input[] = Array.isArray(details.perFileResults) ? details.perFileResults : [details];
  const files = all.filter((one) => isText(one?.path) && isText(one.diff) && !one.isError).map(changeOf);
  return files.length > 0 && (act.kind === 'change' || (act.kind === 'other' && act.name === 'edit')) ? { kind: 'change', files } : act;
}

/** Its rows are `-12|text`, `+12|text` and ` 12|text`, and anything else is a gap. */
function changeOf({ path, op, diff }: Input): FileChange {
  const hunks: string[] = [];
  let [rows, start, shift]: [string[], number, number] = [[], 0, 0];
  const [added, removed] = ['+', '-'].map((sign) => diff.split('\n').filter((row: string) => row.startsWith(sign)).length) as [number, number];
  const close = () => {
    if (rows.length === 0) return;
    const [old, next] = ['+', '-'].map((sign) => rows.filter((row) => !row.startsWith(sign)).length) as [number, number];
    hunks.push(`@@ -${old ? start : start - 1},${old} +${(next ? start : start - 1) + shift},${next} @@`, ...rows);
    shift += next - old;
    rows = [];
  };
  for (const row of diff.split('\n')) {
    const [, sign, number, text] = /^([-+ ])(\d+)\|([^]*)$/.exec(row) ?? [];
    if (!sign) {
      close();
      continue;
    }
    // A row that comes in counts by the new text, all others by the old.
    if (rows.length === 0) start = Number(number) - (sign === '+' ? shift : 0);
    rows.push(sign + text);
  }
  close();
  return { path, how: op === 'create' ? 'new' : op === 'delete' ? 'delete' : 'edit', diff: cutDiff(hunks.map((row) => `${row}\n`).join('')), added, removed };
}
