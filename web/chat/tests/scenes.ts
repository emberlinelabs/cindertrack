import type { Ask, Attachment } from '../../../protocol/events.ts';
import type { Agent, Plan, Preset, SettingValues } from '../../../protocol/services.ts';
import type { ChatLine } from '../../../protocol/wire.ts';
import { chatLine, row } from '../../live/tests/help.ts';

/** Every state of the box and of a question, for a page to look at and for tests. */
export const chatId = 'chataaaaaaaa';
const folder = '/Users/sam/playground/cindertrack';
const minute = 60_000;

const abilities: Agent['abilities'] = {
  steer: true, now: true, takesBack: true, resume: true, branch: true, cutBack: true, images: true, changeInChat: true, fold: true, nativeGoal: true,
  permissions: ['ask', 'edits', 'auto', 'free', 'fenced', 'read', 'plan'], asks: ['permission', 'question', 'plan', 'form'], ownHelpers: 'can-switch-off', skills: 'per-chat', tools: 'mcp', signOut: false,
};
const efforts = ['low', 'medium', 'high', 'xhigh', 'max'];
const agent = (id: string, label: string, models: [string, string, number, string?][], more: Partial<Agent> = {}): Agent => ({
  id, label, own: null, state: 'known', trouble: null, at: 1, installed: true, version: '1', signedIn: true, account: null, toDo: null, abilities,
  models: models.map(([model, name, rank, note]) => ({ id: model, label: name, rank, ...(note && { note }), efforts, defaultEffort: 'high', fast: rank > 2, context: 200_000 })),
  start: { model: models[0]![0], effort: null, permission: 'ask', fast: false }, chosen: { all: {}, project: null }, ...more,
});
export const claude = agent('claude', 'Claude', [['opus', 'Opus 5.6', 3, 'Everyday and hard work'], ['sonnet', 'Sonnet 5.6', 2, 'Clear work, lots of it'], ['haiku', 'Haiku 5', 1, 'Find, read, sum up'], ['fable', 'Fable 5', 4, 'Architecture, long work']]);
export const agents = [
  claude,
  agent('codex', 'Codex', [['gpt-6-sol', 'GPT-6 Sol', 3], ['gpt-6-terra', 'GPT-6 Terra', 2], ['gpt-6-luna', 'GPT-6 Luna', 1]]),
  agent('gemini', 'Gemini', [['neon', 'Gemini 4 Neon', 1], ['helium', 'Gemini Helium', 2]], { signedIn: false, toDo: { command: 'gemini login' } }),
  agent('pi', 'Pi', [['deepseek', 'DeepSeek V4.1 Flash', 1]]),
];
const many = ['OpenCode Go', 'OpenRouter', 'Anthropic'].flatMap((maker) => ['Hy4.1 flash', 'DeepSeek V4.1 Flash', 'GLM 6', 'MiniMax M4', 'Kimi K3.5'].map((name): [string, string, number] => [`${maker} ${name}`.toLowerCase().replaceAll(' ', '-'), `${maker}/${name}`, 1]));
const served = agent('opencode', 'OpenCode', many);
/** One agent with the models of several makers. */
export const opencode: Agent = { ...served, start: { ...served.start, model: null }, models: served.models.map((one) => ({ ...one, maker: one.label.split('/')[0]!, efforts: ['low', 'high'], defaultEffort: null })) };
/** The longest names there are, beside every button the box can have. */
export const wordy = agent('opencode', 'OpenCode', [['go/deepseek', 'OpenCode Go / DeepSeek V4.1 Flash Thinking (long context)', 1]]);
const crowded: Partial<ChatLine> = { adapter: 'opencode', options: { model: 'go/deepseek', effort: 'xhigh', permission: 'free', fast: false }, context: { used: 186_000, size: 200_000 } };
const meter = (id: string, span: '5h' | 'week', share: number) => ({ id, span, only: null, share, resetsAt: Date.now() + 100 * minute, blocked: share >= 1, at: Date.now() });
export const plan = (used = 0.2): Plan => ({
  agents: [{ adapter: 'claude', label: 'Claude', meters: [meter('five_hour', '5h', used), meter('seven_day', 'week', 0.3)], held: [] }, { adapter: 'codex', label: 'Codex', meters: [meter('week', 'week', 0.12)], held: [] }],
});
export const chat = (more: Partial<ChatLine> = {}): ChatLine =>
  chatLine(chatId, {
    projectId: 'p', title: 'A smoother app', adapter: 'claude', options: { model: 'opus', effort: null, permission: 'ask', fast: false }, folder,
    warmUntil: Date.now() + 52 * minute, context: { used: 86_000, size: 200_000 }, changedAt: Date.now(), ...more,
  });
const waiting = (text: string, id: string) => ({ id, text, files: [] });

export const pictureNames = ['a.svg', 'b.svg', 'c.svg'];
const picture = (name: string, caption: string): Attachment & { caption: string } => ({ name, mime: 'image/svg+xml', path: `/data/files/${chatId}/${name}`, bytes: 900, caption });
const once = [{ id: 'once', allows: true, lasts: 'once' }] as const;
const no = { id: 'no', allows: false, lasts: 'once' } as const;
const longText = 'Read all of this part, then write down what you see. '.repeat(60);
export const asks: Record<string, Ask> = {
  run: {
    kind: 'permission', act: { kind: 'run', command: 'npm run build', folder }, reason: 'Build the new version to measure the real page again.',
    fields: [{ name: 'command', value: 'npm run build' }, { name: 'timeout', value: '600000' }],
    choices: [...once, { id: 'chat', allows: true, lasts: 'chat', rule: 'Bash(npm run build:*)' }, { id: 'project', allows: true, lasts: 'project', rule: 'Bash(npm run build:*)' }, no],
  },
  tool: {
    kind: 'permission', act: { kind: 'other', name: 'mcp_notes_write', input: {} }, fields: [{ name: 'text', value: longText }],
    choices: [...once, no, { id: 'kept:a', allows: true, lasts: 'project', rule: `mcp_notes_write ${longText}` }],
  },
  danger: {
    kind: 'permission', helper: 'disk cleanup', act: { kind: 'run', command: 'find . -name "*.log" -mtime +3 -print0 | xargs -0 rm -rf && docker system prune -af --volumes && git clean -fdx && echo "a very long line, to see how it wraps when there is no room"', folder },
    fields: [{ name: 'blockedPath', value: '/var/log' }, { name: 'decisionReason', value: 'The command deletes many files' }], choices: [no, ...once],
  },
  change: {
    kind: 'permission', fields: [], choices: [...once, no],
    act: { kind: 'change', files: [{ path: 'src/home/sleep.ts', how: 'edit', diff: '@@ -11,3 +11,3 @@\n let last = performance.now()\n-const REST_AFTER = 10_000\n+const REST_AFTER = 60_000', added: 1, removed: 1 }, { path: 'src/home/old.ts', how: 'delete' }] },
  },
  short: { kind: 'question', questions: [{ id: 'q', text: 'Reordering the chats 1 second later saves 40 redraws a minute. Is that all right?', many: false, free: true, options: [{ id: 'y', label: 'All right' }, { id: 'n', label: 'Keep it as it is' }] }] },
  longWhy: { kind: 'question', questions: [{ id: 'q', text: `${'Three things are done, and an agent tried to break them. '.repeat(30)}What do you want me to do?`, many: false, free: true, suggests: ['a'], options: [{ id: 'a', label: 'Wait for the tests, then merge' }, { id: 'b', label: 'Merge now' }, { id: 'c', label: 'Not yet' }] }] },
  longAsks: { kind: 'question', questions: [{ id: 'q', text: `Tell me which of these it is to be: ${'the one that keeps what was written, however long that takes, and '.repeat(30)}nothing else`, many: false, free: true, options: [{ id: 'a', label: 'The first' }, { id: 'b', label: 'The second' }] }] },
  dozen: { kind: 'question', questions: [{ id: 'q', text: 'Three things are done. Which of the twelve comes next?', many: false, free: true, options: Array.from({ length: 12 }, (_, at) => ({ id: `${at}`, label: `Number ${at + 1}, with what belongs to it` })) }] },
  longForm: { kind: 'form', server: 'linear', text: `Read this first: https://example.com/${'a'.repeat(200)}`, schema: { type: 'object', properties: { title: { type: 'string', title: 'Task name' } } } },
  several: {
    kind: 'question', questions: [
      { id: 'db', label: 'Data', text: 'Where should the numbers be kept?', many: false, free: true, options: [{ id: 'sqlite', label: 'SQLite', note: 'One file, no server needed.' }, { id: 'pg', label: 'Postgres', note: 'Several machines can write to it.' }] },
      { id: 'os', label: 'Systems', text: 'Which systems does it run on?', many: true, free: false, options: [{ id: 'mac', label: 'macOS' }, { id: 'linux', label: 'Linux' }, { id: 'win', label: 'Windows' }] },
      { id: 'key', label: 'Key', text: 'What is the API key of the meter?', many: false, free: true, secret: true, options: [] },
    ],
  },
  pictures: {
    kind: 'question', pictures: [picture('a.svg', 'A. Workbench'), picture('b.svg', 'B. Newspaper')],
    questions: [{ id: 'q', text: 'Which way do you choose?', many: false, free: true, options: [{ id: 'a', label: 'Workbench', picture: picture('a.svg', '') }, { id: 'b', label: 'Newspaper', picture: picture('b.svg', '') }] }],
  },
  colours: {
    kind: 'question', pictures: [],
    questions: [
      { id: 'colour', label: 'Colour', text: 'Which colour should the home page follow?', many: false, free: true, options: [{ id: 'a', label: 'Brown', picture: picture('a.svg', 'brown.svg') }, { id: 'b', label: 'Green', picture: picture('b.svg', 'green.svg') }] },
      { id: 'parts', label: 'Sections', text: 'Which sections does the home page need?', many: true, free: false, options: [{ id: 'hours', label: 'Opening hours' }, { id: 'map', label: 'Map' }] },
    ],
  },
  lost: {
    kind: 'question', pictures: [picture('a.svg', 'Before the fix'), picture('gone.png', 'After the fix')],
    questions: [{ id: 'q', text: 'Which one is as you meant it?', many: false, free: false, options: [{ id: 'a', label: 'Before' }, { id: 'b', label: 'After' }] }],
  },
  plan: { kind: 'plan', text: '## The fire ring runs evenly\n\n1. Draw the cold coals once and keep them as the ground.\n2. Draw only the sparks in each frame.\n3. Measure again at `120 Hz`, under 17 ms is needed.\n\n- No change of colour or shape.\n- Test: `npm test`' },
  form: {
    kind: 'form', server: 'linear', text: 'Create a new issue in Linear',
    schema: { type: 'object', required: ['title', 'team'], properties: { title: { type: 'string', title: 'Task name', minLength: 3 }, team: { type: 'string', title: 'Team', enum: ['web', 'core'] }, points: { type: 'integer', title: 'Points', description: 'From 1 to 8', minimum: 1, maximum: 8 }, urgent: { type: 'boolean', title: 'Urgent' }, tags: { type: 'array', title: 'Labels', minItems: 1, items: { enum: ['bug', 'polish'] } } } },
  },
  page: { kind: 'form', server: 'github', text: 'Sign in to GitHub to read the issues', address: 'https://github.com/login/device?code=ABCD-1234' },
};
export const askRow = (name: string, ago = 40_000, seq = 5, ask = asks[name]!) => row(seq, 'ask', { askId: `ask-${name}`, ask, answer: null, state: 'open', by: null }, { at: Date.now() - ago, itemId: `item-${name}`, turnId: `turn-${name}` });

export interface Scene {
  chat?: Partial<ChatLine>;
  asks?: string[];
  draft?: string;
  agents?: Agent[];
  presets?: Preset[];
  used?: number;
  isAway?: boolean;
  missing?: boolean;
  isNew?: boolean;
  settings?: Partial<SettingValues>;
  /** The names of goals of the chat that are done, each with the line of the talk that says so. */
  ended?: string[];
}
export const scenes: Record<string, Scene> = {
  rest: {},
  vim: { settings: { vimKeys: true } },
  suggested: { chat: { suggested: 'Write tests for this part, then commit' }, settings: { suggestNext: true } },
  ended: { ended: ['Pay with one press'] },
  endedLong: { ended: [`${'Pay with one press, also from the cart, '.repeat(4)}and AWordOfALengthThatNobodyBreaksWithoutBeingTold`, 'לשלם בלחיצה אחת גם מהעגלה ובלי לטעון את הדף מחדש'] },
  written: { draft: 'Measure the seven home pages on a phone again, three times each.\nFix any page over 17 ms right away.' },
  working: { chat: { state: 'working', since: Date.now() - 4 * minute } },
  queue: { chat: { state: 'working', queue: [waiting('When done, commit it part by part', 'm1'), waiting('Measure on a 60 Hz screen too, then write the numbers into the README so that the next one need not measure it all again', 'm2'), waiting('/review main', 'm3')], given: ['m1'] }, draft: 'And remember to run the tests' },
  queueFour: { chat: { state: 'working', queue: ['given', 'one', 'two', 'three'].map((text) => waiting(text, `m-${text}`)), given: ['m-given'] } },
  queueFile: { chat: { state: 'working', queue: [{ ...waiting('Look at this place, it seems to be cut off here', 'm1'), files: [{ name: 'a.jpg', mime: 'image/jpeg', path: `/data/files/${chatId}/a.jpg`, bytes: 9000 }] }], given: ['m1'] } },
  queueLater: { chat: { state: 'working', queue: [{ ...waiting('Measure it once more tonight', 'm1'), later: { at: Date.now() + 3 * 3_600_000 } }] } },
  held: { chat: { queue: [waiting('When done, commit it part by part', 'm1')], queueHeld: true } },
  ...Object.fromEntries(Object.keys(asks).map((name) => [name, { chat: { state: 'asking' as const }, asks: [name] }])),
  two: { chat: { state: 'asking' }, asks: ['run', 'short'] },
  tool: { chat: { state: 'asking' }, asks: ['tool'] },
  both: { chat: { state: 'asking' }, asks: ['run'], draft: 'Wait, let me look' },
  away: { isAway: true, draft: 'Sent from the train' },
  limit: { used: 1 },
  signedOut: { agents: [{ ...claude, signedIn: false, toDo: { command: 'claude login' } }], draft: 'Still here' },
  folderGone: { missing: true, draft: 'Still here' },
  new: { isNew: true },
  presets: { isNew: true, presets: [{ id: 'p1', name: 'Close read', note: 'Read large changes again', adapter: 'codex', model: 'gpt-6-sol', effort: 'max', permission: 'read' }, { id: 'p2', name: 'Quick fix', note: '', adapter: 'claude', model: 'haiku', effort: 'low', permission: 'edits' }, { id: 'p3', name: 'Try an old model', note: '', adapter: 'claude', model: 'opus-1', effort: null, permission: 'ask', gone: 'model' }] },
  manyNew: { isNew: true, agents: [opencode, ...agents] },
  strayEffort: { chat: { adapter: 'opencode', options: { model: 'opencode-go-glm-6', effort: 'xhigh', permission: 'ask', fast: false } }, agents: [...agents, opencode] },
  many: { chat: { adapter: 'opencode', options: { model: 'opencode-go-glm-6', effort: null, permission: 'ask', fast: false } }, agents: [...agents, opencode] },
  full: { chat: { context: { used: 124_000, size: 200_000 } } },
  fullWorking: { chat: { state: 'working', since: Date.now() - 4 * minute, context: { used: 180_000, size: 200_000 } } },
  fullWritten: { chat: { context: { used: 180_000, size: 200_000 } }, draft: 'Measure the seven home pages on a phone again, three times each.\nFix any page over 17 ms right away.\nThen write the numbers into the README.' },
  crowded: { chat: crowded, agents: [wordy], draft: 'Just fix it' },
  crowdedWorking: { chat: { ...crowded, state: 'working', since: Date.now() - 4 * minute }, agents: [wordy], draft: 'Just fix it' },
  crowdedClimbs: { chat: { ...crowded, options: { ...crowded.options!, effort: 'medium', climbs: ['medium', 'high'] } }, agents: [wordy], draft: 'Just fix it' },
};
