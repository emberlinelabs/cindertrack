import type { Act } from '../../protocol/events.ts';
import type { ItemOf } from '../../protocol/items.ts';
import { visible } from '../../protocol/visible.ts';
import { around, facts, lowerFirst, t, upperFirst, withMore, type WordKey } from '../words/words.ts';
import { filesOf } from './files.ts';
import { isOutside, leadsTo, nameOf } from './links.ts';
import { ownTool, type OwnTool } from './own-tools.ts';
import { shortOf } from './short-command.ts';
import { stillFailed } from './turns.ts';

type ActRow = ItemOf<'act'>;
type State = ActRow['body']['state'];
type Tense = 'asks' | 'doing' | 'did' | 'inVain' | 'refusedTo' | 'cut';

/** The sentence of an act: what stands before the thing it is about, the thing, and what stands after. */
export interface ActLine {
  before: string;
  what: string;
  after: string;
  /** The thing is code: a command, a pattern, a file name. */
  isCode: boolean;
  /** It tells of something that failed or was refused. */
  isWrong?: boolean;
  /** The end of `after` that says in which folder a command ran. */
  where?: string;
}
/** What a sentence is made from: a row of the talk, or an act of the flow. */
export interface Told { body: Pick<ActRow['body'], 'act' | 'state' | 'output'> }

/** Success is said only when it is there. What the person refused is no failure, and what has no result was begun. */
const tenses: Record<State, Tense> = { running: 'doing', ok: 'did', failed: 'inVain', refused: 'refusedTo', lost: 'cut' };

/** What an agent that works over ssh does on the other computer; it asks the web and its helpers from here. */
export const isOfFiles = ({ kind }: Act): boolean => kind === 'run' || kind === 'read' || kind === 'change' || kind === 'search';

/** Of an act that is `lost`. While its turn goes on only a Stop can have ended it. */
export const howCut = (turn: ItemOf<'turn'> | null): string => t(turn?.body.how === 'stopped' || turn?.body.how === 'running' ? 'act.isStopped' : 'act.isCut');

const kinds = { run: 'run', read: 'read', change: 'change', search: 'search', fetch: 'fetch', helper: 'helper', plan: 'plan', other: 'unknown' } as const;

/** An act of one of our own tools, which have sentences of their own. */
export const ownOf = (act: Act) => (act.kind === 'other' ? ownTool('other', act.name) : act.kind === 'run' ? ownTool('run', act.command) : null);

const ownSentence = (tool: OwnTool, state: State): string => t(`act.own.${tool}.${state === 'running' || state === 'lost' ? 'doing' : state === 'ok' ? 'did' : 'inVain'}`);

/** What a tool of a server was given to run: to a person that is a command like any other, whoever carries it out. */
export function codeOf(act: Act): { text: string; language: string } | null {
  if (act.kind !== 'other' || !serverOf(act.name)) return null;
  const { code, language } = (act.input ?? {}) as Record<string, unknown>;
  return typeof code === 'string' && typeof language === 'string' ? { text: code, language: language === 'shell' ? 'bash' : language } : null;
}
/** Such a tool starts at home, so what it is given begins with the way into the project, which says nothing. */
const firstStep = (code: string): string => code.replace(/^\s*cd (?:"[^"\n]*"|'[^'\n]*'|\S+?)\s*(?:&&|;|\n)\s*/, '');

/** `waits`: it has not begun, the person has to say yes first. Then the tool and all it was given are named as they are. `inTalk`: a command is said by what it runs, and where, if that is not the `folder` of the project. */
export function lineOf({ body: { act: called, state } }: Told, waits = false, inTalk?: { folder: string | undefined }): ActLine {
  const code = waits ? null : codeOf(called);
  const act: Act = code ? { kind: 'run', command: firstStep(code.text) } : called;
  const tool = ownOf(act);
  if (tool) return { before: waits ? withMore(t('act.waits'), lowerFirst(ownSentence(tool, 'running'))) : ownSentence(tool, state), what: '', after: '', isCode: false };
  const tense = waits ? 'asks' : tenses[state];
  const short = inTalk && !waits && act.kind === 'run' ? shortOf(act.command, inTalk.folder, state === 'failed') : null;
  const [what, isCode] = short ? [short.said, true] as const : aboutOf(act);
  // The agent is still writing down what it wants to do.
  if (!what && state === 'running') return { before: t('act.arriving'), what: '', after: '', isCode: false };
  const [before, behind] = around(verbOf(act, tense), 'what');
  const others = act.kind === 'change' ? act.files.length - 1 : 0;
  const where = short?.where ? ` ${t('act.in', { where: visible(short.where) })}` : '';
  const after = (others > 0 ? t('act.andMore', { what: '', count: others }) + behind : behind) + where;
  // Of an address or a command no sign is left out.
  return { before, what: isCode || act.kind === 'fetch' ? visible(what) : what, after, isCode, ...(where && { where }) };
}

function verbOf(act: Act, tense: Tense): WordKey {
  const how = act.kind === 'change' && act.files.length === 1 ? act.files[0]!.how : 'edit';
  if (tense === 'did' && how !== 'edit') return `act.did.${how}`;
  return `act.${tense}.${kinds[act.kind]}`;
}

function aboutOf(act: Act): [what: string, isCode: boolean] {
  switch (act.kind) {
    case 'run':
      return [act.command.trim().split('\n', 1)[0]!, true];
    case 'read':
      return [nameOf(act.path), true];
    case 'change': {
      const [first, ...others] = act.files;
      return [first ? nameOf(first.path) : '', true];
    }
    case 'search':
      return [act.query, true];
    case 'fetch': {
      const place = leadsTo(act.address);
      return [place ? place.host + new URL(place.href).pathname.replace(/\/$/, '') : act.address, false];
    }
    case 'helper':
      return [act.title, false];
    case 'plan':
      return [t('act.steps', { done: act.steps.filter(({ state }) => state === 'done').length, count: act.steps.length }), false];
    case 'other':
      return [act.name.replace(/^mcp__(.+?)__/, (_, server: string) => `${shortServer(server)} `).replaceAll('__', ' '), true];
  }
}

/** The whole sentence, for a list, a screen reader or a name. */
export const sentenceOf = (row: ActRow, waits = false): string => {
  const { before, what, after } = lineOf(row, waits);
  return before + what + after;
};

/** What an act of a kind we do not know was given, one field a line, nothing left out. */
export function fieldsOf(input: unknown): { name: string; value: string }[] {
  if (input === null || typeof input !== 'object') return input === undefined || input === null || input === '' ? [] : [{ name: '', value: String(input) }];
  return Object.entries(input).map(([name, value]) => ({ name, value: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }));
}
/** The field that says most, for the closed line; of our own tools only one that a person can read. */
export const gistOf = (input: unknown, isOwn = false): string => {
  const fields = fieldsOf(input);
  const told = fields.find(({ name }) => /^(?:title|query|name|path|file|url|address|command|text|question|description)$/i.test(name)) ?? (isOwn ? undefined : fields.find(({ value }) => value.length < 200));
  return told?.value.split('\n', 1)[0] ?? '';
};

/** A tool by its server, as Claude (`mcp__figma__get_file`) and Codex (`figma.get_file`) call it. Without a server an agent has it in itself. */
const serverOf = (name: string) => name.match(/^mcp__(.+?)__|^([\w-]+)\./)?.slice(1).find(Boolean);
/** Claude puts before it where a server comes from: `plugin_figma_figma`, `claude_ai_Gmail`. */
const shortServer = (server: string): string => server.replace(/^plugin_(.+)_\1$/, '$1').replace(/^(?:plugin|claude_ai)_/, '');
/** The site or the server an act asked; undefined: none, as far as one can tell. */
function placeOf(act: Act): string | undefined {
  if (act.kind === 'fetch') return leadsTo(act.address)?.host ?? act.address;
  const server = act.kind === 'other' && !ownOf(act) ? serverOf(act.name) : undefined;
  return server === 'cindertrack' ? undefined : server && shortServer(server);
}

/** "npm test failed". One of our own tools has a sentence and no name. */
export function wrongLine(row: Told, folder?: string): ActLine {
  const line = lineOf(row, false, { folder });
  const how = t(row.body.state === 'refused' ? 'act.isRefused' : 'act.failed');
  return { ...(line.what ? { ...line, before: '', after: `${line.where ?? ''} ${how}` } : { ...line, before: lowerFirst(facts(line.before, how)) }), isWrong: true };
}

/** So many files that were read are named; the others are counted. */
const mostNamed = 2;

/**
 * Several acts in one line, under the words that announced them. First what may need the person: what failed and never went well later, what was cut
 * off, and the files that are another now, those outside the project apart. Then what the agent knows and did: what it read, by name, how much it ran,
 * and where else it was. Is there none of it, the last act stands there.
 */
export function sumOf(acts: Told[], folder: string | undefined): ActLine[] {
  const failed = stillFailed(acts);
  const wrong = failed.find(({ body }) => body.state === 'failed') ?? failed[0];
  if (acts.length === 1 && !wrong && acts[0]!.body.act.kind !== 'change') return [lineOf(acts[0]!, false, { folder })];
  const cut = acts.findLast(({ body }) => body.state === 'lost');
  const well = acts.filter(({ body }) => body.state === 'ok');
  const files = filesOf(well.flatMap(({ body: { act } }) => (act.kind === 'change' ? act.files : [])));
  const [out, within] = [files.filter(({ path }) => isOutside(path, folder)), files.filter(({ path }) => !isOutside(path, folder))];
  const own = well.findLast(({ body }) => ownOf(body.act));
  const ran = well.filter(({ body: { act } }) => !ownOf(act) && (act.kind === 'run' || codeOf(act)));
  const read = [...new Set(well.flatMap(({ body: { act } }) => (act.kind === 'read' ? [act.path] : [])))].map(nameOf);
  const placesOf = (kind: Act['kind']) => [...new Set(well.flatMap(({ body: { act } }) => (act.kind === kind && !codeOf(act) ? (placeOf(act) ?? []) : [])))];
  const lines: ActLine[] = [];
  // Each name is a part of its own, so the commas between them are no code.
  const name = (key: WordKey, names: string[], isCode: boolean) => {
    const [before, after] = around(key, 'what');
    const more = names.length - mostNamed;
    lines.push(...names.slice(0, mostNamed).map((what, index, named) => ({
      before: index === 0 ? before : '',
      what: visible(what),
      after: index < named.length - 1 ? '' : (more > 0 ? t('act.andMore', { what: '', count: more }) : '') + after,
      isCode,
    })));
  };
  if (wrong) lines.push(wrongLine(wrong, folder));
  if (cut) lines.push(lineOf(cut, false, { folder }));
  name('act.outside', out.map(({ path }) => nameOf(path)), true);
  if (within.length > 0) lines.push(lineOf({ body: { act: { kind: 'change', files: within.map(({ path, how }) => ({ path, how })) }, state: 'ok' } }));
  if (own) lines.push(lineOf(own));
  name('act.did.read', read, true);
  if (ran.length > 0) lines.push(ran.length === 1 ? lineOf(ran[0]!, false, { folder }) : { before: t('act.ran', { count: ran.length }), what: '', after: '', isCode: false });
  name('act.did.fetch', placesOf('fetch'), false);
  name('act.did.unknown', placesOf('other'), false);
  if (lines.length === 0) lines.push(lineOf(acts.at(-1)!, false, { folder }));
  return lines.map((line, index) => ({ ...line, before: index === 0 ? upperFirst(line.before) : lowerFirst(line.before) }));
}
