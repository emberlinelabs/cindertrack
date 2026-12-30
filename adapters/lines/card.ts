import { z } from 'zod';

import { PermissionSchema } from '../../protocol/commands.ts';
import { faultOf } from '../../protocol/fault.ts';

/**
 * A card says how to speak with an agent that has a command line. It is data that a person can write too: words, tables and paths to values.
 * There are no expressions and no patterns in it. What it cannot say is a reason to write an adapter (`README.md`).
 */

const word = z.string().max(4_000);
const words = z.array(word).max(60);
/** `a.b.c`: the way to a value in a line. A number is a place in a list. */
const way = z.string().min(1).max(200);
const plainValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);
/** By the way to a value: what it is, one of what it may be, or only whether it is there. */
const matches = z.record(way, z.union([plainValue, z.array(plainValue).min(1).max(50), z.strictObject({ there: z.boolean() })]));
export type Matches = z.infer<typeof matches>;

/** What can be put among the words of a command line. One that has no value now leaves its words out. */
const puts = [
  'message', 'message-file', 'session', 'model', 'effort', 'permission', 'folder',
  /** Those that can be several are put once for each. */
  'more-folders', 'pictures',
  /** A folder with a folder for each skill of ours. */
  'skills-folder',
  /** A JSON file with our tool server in it, as `servers` says. */
  'servers-file',
  /** A folder of our own that is thrown away with the chat's process. */
  'scratch',
] as const;
export type Put = (typeof puts)[number];
/** `{}` in `as` is where the value goes: `["--model", "{}"]` or `["--model={}"]`. */
const Part = z.union([word, z.strictObject({ put: z.enum(puts), as: words.min(1).default(['{}']) })]);
export type Part = z.infer<typeof Part>;
const parts = z.array(Part).max(100);

const tools = ['execute', 'read', 'edit', 'delete', 'search', 'fetch', 'think', 'todo'] as const;

const at = {
  /** The line this rule is for. Every rule that fits is followed; a line that none fits is shown as it is. */
  when: matches.default({}),
  /** The rule is for each member of this list in the line, if `is` fits it. All other ways then begin at the member. */
  each: way.optional(),
  is: matches.default({}),
  /** The call of the helper that did this. Always looked for in the line itself. */
  parent: way.optional(),
};
const rule = <Then extends string, Shape extends z.ZodRawShape>(then: Then, shape: Shape) => z.strictObject({ then: z.literal(then), ...at, ...shape });
const Rule = z.discriminatedUnion('then', [
  /** `grows`: it is a piece, and the next one goes on where it ends. */
  rule('words', { text: way, grows: z.boolean().default(false) }),
  rule('thought', { text: way, grows: z.boolean().default(false) }),
  /** `input` may be fields or a text with JSON in it. */
  rule('act', { id: way, name: way, input: way.optional() }),
  rule('act-over', { id: way, output: way.optional(), failed: matches.optional() }),
  rule('used', { input: way, output: way, cacheRead: way.optional(), cacheWritten: way.optional() }),
  rule('identity', { session: way, model: way.optional() }),
  rule('said', { text: way, level: z.enum(['info', 'warning']).default('info') }),
  /** The last line of a turn. */
  rule('over', { failed: matches.optional(), error: way.optional() }),
  rule('nothing', {}),
]);
export type Rule = z.infer<typeof Rule>;

const Side = (place: z.ZodString) => z.strictObject({
  /** The files with what the agent is told; a new one becomes the first. */
  instructions: z.array(place).max(10).default([]),
  /** Folders with a folder for each skill. */
  skills: z.array(place).max(10).default([]),
  servers: z.strictObject({
    file: place, at: z.array(z.string().min(1)).min(1).max(5),
    /** It wants to be told of what kind each server is. */
    type: z.boolean().default(false),
    /** The field that says whether one is on. */
    off: z.enum(['enabled', 'disabled']).optional(),
  }).optional(),
});
const isClean = (place: string) => !place.includes('\\') && !place.includes('\0') && !place.split('/').some((part) => part === '..' || part === '.');
const inHome = z.string().max(500).refine((place) => place.startsWith('~/') && place.length > 2 && isClean(place), 'has to begin with "~/" and stay in there');
const inProject = z.string().max(500).refine((place) => place !== '' && !/^[/~]/.test(place) && isClean(place), 'has to be a path within the project');

const Model = z.strictObject({
  id: z.string().min(1).max(200), label: z.string().max(200).optional(), note: z.string().max(500).optional(),
  efforts: z.array(z.string().min(1).max(50)).max(20).default([]), defaultEffort: z.string().nullable().default(null), context: z.number().int().positive().nullable().default(null),
});

const Shape = z.strictObject({
  name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/, 'small letters, digits and "-" only, at most 32'),
  label: z.string().trim().min(1).max(40),
  /** `acp`: the Agent Client Protocol. `lines`: a run for each turn, with a line of JSON for each event. `text`: a run for each turn that prints its answer. `terminal`: only a screen. */
  speaks: z.enum(['acp', 'lines', 'text', 'terminal']),
  note: z.string().max(500).optional(),
  untried: z.boolean().default(false),
  mark: z.strictObject({
    path: z.string().max(8_000).regex(/^[MmLlHhVvCcSsQqTtAaZzEe0-9\s,.+-]+$/, 'has to be the path of an SVG'),
    box: z.number().positive().max(4_096), colour: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  }).optional(),
  /** Names or whole paths. The first that is there is taken. */
  program: z.array(z.string().min(1).max(1_000)).min(1).max(10),
  version: words.default(['--version']),
  install: z.strictObject({ command: word.optional(), address: z.url({ protocol: /^https?$/ }).optional() }).default({}),
  signIn: z.strictObject({
    command: word,
    /** Words that end with 0 when somebody is signed in. */
    check: words.optional(),
    /** A key in one of these counts as a sign-in, and is the only one of any provider that the program gets to see. */
    keys: z.array(z.string().min(1).max(100)).max(20).default([]),
    /** What it says when nobody is signed in. */
    says: words.default([]),
    /** The command that signs a person out. Left out: only the program itself can. */
    out: word.optional(),
  }).optional(),
  environment: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), word).default({}),
  /** What stands behind the program, for a new chat, to go on with one, and to go on with one as a new one. The message goes over stdin if no part puts it. */
  begin: parts,
  goOn: parts.optional(),
  branch: parts.optional(),
  /** `ours`: we choose the id and give it with `begin`. `theirs`: a rule `identity` finds it. */
  session: z.enum(['ours', 'theirs']).optional(),
  /** What the program says when it does not know a session any more. */
  forgotten: words.default([]),
  /** The words for each way of acting it really has. With `acp` the one word is the name of the mode, and none means that it needs no mode. */
  permissions: z.partialRecord(PermissionSchema, words).refine((all) => Object.keys(all).length > 0, 'needs at least one'),
  models: z.strictObject({ list: z.array(Model).max(200).default([]), /** Words that print one id a line. */ ask: words.optional() }).default({ list: [] }),
  /** Whether it starts helpers of its own. */
  helpers: z.enum(['none', 'always-on']).default('always-on'),
  /** How our tool server stands in the file: where, and whether its kind is said. */
  servers: z.strictObject({ at: z.array(z.string().min(1)).min(1).max(5), type: z.boolean().default(false) }).optional(),
  rules: z.array(Rule).max(100).default([]),
  /** The way to what names a line that no rule fits. */
  kindOf: way.default('type'),
  /** Its tools by what they do. The others are shown with their name and what they were given. */
  tools: z.record(z.string(), z.enum(tools)).default({}),
  /** For `text`: lines that begin so are no part of the answer. */
  drop: words.default([]),
  stop: z.enum(['SIGINT', 'SIGTERM']).default('SIGINT'),
  /** `fine`: the codes of a run that went well. `means`: what the others say. */
  exit: z.strictObject({ fine: z.array(z.number().int()).min(1).default([0]), means: z.record(z.string().regex(/^\d{1,3}$/), z.string().max(300)).default({}) }).default({ fine: [0], means: {} }),
  /** Besides the usual ones: words with which it asks for a key press. */
  asks: words.default([]),
  places: z.strictObject({ person: Side(inHome).optional(), project: Side(inProject).optional() }).default({}),
});

const putsOf = (some: readonly Part[] | undefined) => (some ?? []).flatMap((part) => (typeof part === 'string' ? [] : part.put));

export const CardSchema = Shape.superRefine((card, context) => {
  const wrong = (path: PropertyKey[], message: string) => context.addIssue({ code: 'custom', path, message });
  const ways = { begin: card.begin, goOn: card.goOn, branch: card.branch };
  for (const [name, some] of Object.entries(ways)) {
    const all = putsOf(some);
    if (all.filter((put) => put === 'message' || put === 'message-file').length > 1) wrong([name], 'puts the message twice');
    if (some && card.speaks !== 'acp' && !all.includes('permission') && Object.values(card.permissions).some((words) => words!.length > 0)) wrong([name], 'does not put the permission, so it would not hold');
    for (const [index, part] of (some ?? []).entries()) {
      if (typeof part !== 'string' && part.put !== 'permission' && !part.as.some((one) => one.includes('{}'))) wrong([name, index, 'as'], 'has no "{}" for the value');
    }
  }
  if (putsOf([...card.begin, ...(card.goOn ?? []), ...(card.branch ?? [])]).includes('servers-file') && !card.servers) wrong(['servers'], 'is missing: a part puts a file with them');
  if (card.speaks === 'lines' && !card.rules.some(({ then }) => then === 'words')) wrong(['rules'], 'no rule finds the words of the answer');
  if (card.speaks !== 'lines' && card.rules.length > 0) wrong(['rules'], 'are only for a card that speaks "lines"');
  if (card.speaks === 'lines' || card.speaks === 'text') {
    if (card.goOn && !card.session) wrong(['session'], 'is missing: who chooses the id to go on with?');
    for (const name of ['goOn', 'branch'] as const) if (card[name] && !putsOf(card[name]).includes('session')) wrong([name], 'does not put the session, so nobody knows which chat it goes on with');
    if (card.branch && !card.goOn) wrong(['branch'], 'needs "goOn" too');
    if (card.session === 'theirs' && !card.rules.some(({ then }) => then === 'identity')) wrong(['rules'], 'no rule finds the id of the session');
  }
  if (card.session === 'ours' && !putsOf(card.begin).includes('session')) wrong(['begin'], 'does not put the session, though the id is ours');
});
export type Card = z.infer<typeof CardSchema>;

/** A card, or everything that is wrong with it, a line for each place. */
export function readCard(value: unknown): Card {
  const read = CardSchema.safeParse(value);
  if (read.success) return read.data;
  const wrong = read.error.issues.map((issue) => {
    const fault = faultOf(issue);
    return fault === issue.message && issue.path.length > 0 ? `${issue.path.join('.')}: ${fault}` : fault;
  });
  throw Object.assign(new Error(wrong.join('\n')), { code: 'bad-card' });
}

export const doesPut = (card: Pick<Card, 'begin'>, put: Put): boolean => putsOf(card.begin).includes(put);
