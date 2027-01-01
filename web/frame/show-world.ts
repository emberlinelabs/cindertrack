import type { Doing } from '../../protocol/events.ts';
import type { Goal, GoalLine } from '../../protocol/goals.ts';
import type { Item } from '../../protocol/items.ts';
import type { AgentCommand, SettingsAnswer } from '../../protocol/services.ts';
import type { ChatLine, ClientFrame, ServerFrame } from '../../protocol/wire.ts';
import { moreAnswers, rowsOf } from './show-more.ts';

/** The shared example of the drawn pages, told by a line that is not there: for show.html and the tests in a browser. */
const minute = 60_000;
const now = Date.now();
const at = (minutes: number) => now - minutes * minute;
const options = { model: 'Opus 5.6', effort: 'high', permission: 'ask', fast: false } as const;

export const projects = ['cindertrack', 'pocket-notes', 'aurora-shop', 'pulse-api'].map((id) => ({ id, name: id, path: `/Users/sam/playground/${id}`, missing: false }));

function chat(id: string, projectId: string, title: string, adapter: string, more: Partial<ChatLine> = {}): ChatLine {
  return {
    id, projectId, title, adapter, options, state: 'resting', parentChatId: null, doing: null, since: null, background: [], warmUntil: null, context: { used: 84_000, size: 200_000 }, queue: [], queueHeld: false,
    draft: null, unread: false, pinned: false, sleepsUntil: null, archivedAt: null, folder: `/Users/sam/playground/${projectId}`, branch: 'main', cursor: { epoch: 0, seq: 40 }, createdAt: at(300), changedAt: at(20), ...more,
  };
}
const works = (minutes: number, kind: Doing['kind'], text: string): Partial<ChatLine> => ({ state: 'working', since: at(minutes), changedAt: at(0), doing: { kind, text } });
const warm = (minutes: number): Partial<ChatLine> => ({ warmUntil: now + minutes * minute, changedAt: at(60 - minutes) });

export const chats: ChatLine[] = [
  chat('smooth', 'cindertrack', 'A smoother app', 'claude', { warmUntil: now + 52 * minute, changedAt: at(6) }),
  chat('sync', 'pocket-notes', 'Fix conflicts while syncing', 'claude', { state: 'asking', since: at(2), changedAt: at(2), doing: { kind: 'run', text: 'git push' }, warmUntil: now + 58 * minute }),
  chat('e2e', 'aurora-shop', 'Test the whole checkout flow', 'claude', works(3, 'run', 'npm run e2e')),
  chat('metrics', 'pulse-api', 'Cache for the metrics page', 'codex', works(8, 'change', 'metrics.ts')),
  chat('german', 'pocket-notes', 'Translate the app into German', 'gemini', works(12, 'change', 'help.de.md')),
  chat('leak', 'cindertrack', 'Find the memory leak after hours open', 'pi', works(0.7, 'read', 'ws.ts')),
  chat('pay', 'aurora-shop', 'Add Apple Pay to the checkout', 'claude', warm(41)),
  chat('tables', 'pulse-api', 'Merge the two user tables', 'claude', warm(23)),
  chat('tags', 'pocket-notes', 'Find notes by tag', 'claude', warm(6)),
  chat('node', 'pulse-api', 'Move to Node 26 and clear warnings', 'codex', { changedAt: at(3 * 60) }),
  chat('pounds', 'aurora-shop', 'Prices in pounds and euros', 'claude', { changedAt: at(5 * 60) }),
  chat('nightly', 'pulse-api', 'Fix the nightly metrics rollup', 'claude', { changedAt: at(26 * 60), branch: 'goal/fix-the-nightly-metrics-rollup', cameFrom: { chatId: 'tables', title: 'Merge the two user tables', itemId: null } }),
  chat('empty', 'pocket-notes', 'The screen with no notes yet', 'gemini', { changedAt: at(28 * 60) }),
];

function goal(id: string, title: string, state: GoalLine['state'], more: Partial<GoalLine> = {}): GoalLine {
  return { id, projectId: 'cindertrack', leadChatId: 'smooth', title, state, round: 1, question: null, known: [], adapter: 'claude', model: 'Opus 5.6', doing: null, used: null, changedAt: at(10), startedAt: at(90), ...more };
}
export const goals: GoalLine[] = [
  goal('less', 'The chat list redraws less', 'needs-you', { adapter: 'pi', changedAt: at(6), question: { id: 'order', text: 'Reordering chats a second later saves 40 redraws a minute. Is that all right?', options: ['That is fine', 'Keep it as before'] } }),
  goal('ring', 'The fire ring runs without stutter', 'ready', { round: 2, used: 0.012, decidedAlone: 1, known: [{ kind: 'measure', ok: true, value: '16.4 ms' }, { kind: 'tests', ok: true }, { kind: 'tried', ok: true }] }),
  goal('sleep', 'Home page rests after a minute', 'ready', { used: 0.003, known: [{ kind: 'tests', ok: true }, { kind: 'missing', ok: false, value: 'read' }] }),
  goal('measure', 'Measure the seven home pages on a phone again', 'working', { model: 'Sonnet 5.6', doing: { kind: 'run', text: 'measure-frames.mjs' }, startedAt: at(4) }),
  goal('menu', 'The chat row menu opens faster', 'working', { adapter: 'gemini', model: 'Gemini 4 Neon', doing: { kind: 'change', text: 'chat-menu.tsx' }, startedAt: at(11) }),
  goal('heavy', 'Open heavy chats faster', 'done'), goal('words', 'Load less text at the start', 'done'), goal('jump', 'Fix the jumping scroll', 'done'),
  goal('payment', 'Add Apple Pay to the checkout', 'ready', { projectId: 'aurora-shop', leadChatId: 'pay', used: 0.002 }),
];

/** Names as they are written from right to left; the words around them stay, for there are none in Hebrew yet. */
export function inHebrew(): void {
  const names: Record<string, string> = {
    smooth: 'האפליקציה רצה חלק יותר', sync: 'תיקון התנגשות בסנכרון של notes.db', e2e: 'בדיקות מקצה לקצה לרכישה (3 דפדפנים)', german: 'תרגום לגרמנית', pay: 'Apple Pay בדף התשלום', tags: 'חיפוש פתקים לפי תגית',
    less: 'רשימת הצ׳אטים מצוירת פחות', ring: 'טבעת האש זזה חלק, 16.4 ms', sleep: 'דף הבית נח אחרי דקה', measure: 'מדידה בטלפון', menu: 'תפריט מהיר יותר', 'pocket-notes': 'פתקים',
  };
  for (const one of [...chats, ...goals]) one.title = names[one.id] ?? one.title;
  for (const one of projects) one.name = names[one.id] ?? one.name;
}

const proof = (id: string, kind: 'tests' | 'measure' | 'tried' | 'missing', text: string, more = {}) => ({ id, round: 2, kind, text, ok: kind !== 'missing', old: false, chatId: null, at: at(20), ...more });
const wholeGoal = (line: GoalLine): Goal => ({
  ...line, wish: 'every frame has to be under 17 ms.', cap: 0.02, branch: 'ring', missing: [], landing: { how: 'merge-push', into: 'custom', after: 'npm run build' },
  proofs: [proof('p1', 'measure', 'Each frame', { value: '16.4 ms', target: '< 17' }), proof('p2', 'tests', 'Tests  49 passed (49)', { command: 'npm test', found: 49 }), proof('p3', 'tried', 'Sonnet 5.6', { found: 3, fixed: 3 }), proof('p4', 'missing', 'Not tried on a real iPhone')],
  files: [{ path: 'src/home/ring.tsx', added: 41, removed: 19 }, { path: 'src/home/ring-drawing.ts', added: 58, removed: 22 }, { path: 'src/home/sleep.ts', added: 4, removed: 3 }, { path: 'src/home/ring.test.tsx', added: 187, removed: 6 }],
  turns: [
    { chatId: 'c1', round: 1, role: 'maker', adapter: 'claude', model: 'Opus 5.6', took: 42 * minute, used: 0.007 }, { chatId: 'c2', round: 1, role: 'breaker', adapter: 'claude', model: 'Sonnet 5.6', took: 9 * minute, used: 0.001 },
    { chatId: 'c1', round: 2, role: 'maker', adapter: 'claude', model: 'Opus 5.6', took: 18 * minute, used: 0.004 },
  ],
  holds: { proof: 'p2', state: 'done', whole: 'held', took: 90_000, pieces: [{ path: 'src/home/sleep.ts', from: 12, to: 15, added: 4, removed: 3, held: false }, { path: 'src/home/ring.tsx', from: 40, to: 80, added: 41, removed: 19, held: true }] },
  ...(line.decidedAlone && { decided: [{ id: 'd1', question: 'With nobody touching it, how long before the fire ring rests?', answer: 'After 60 seconds', options: ['After 60 seconds', 'After 10 seconds', 'It never rests'], at: at(200) }] }),
  lands: {
    key: 'land.merge-push', values: { branch: 'ring', into: 'custom', server: 'origin/custom' }, text: 'Merges ring into custom and pushes to origin/custom.', seen: 'x',
    commits: { files: 3, by: 'app', agent: true, then: 'Merges ring into custom and pushes to origin/custom.' },
  }, apart: [], ignored: null, stuck: null, landed: null, takesBack: null,
  ...(line.state === 'done' && {
    lands: null, landed: { what: { how: 'merge-push', commit: 'c0ffee', commits: 3, leftOut: [], branch: 'ring', into: 'custom', server: 'origin/custom', here: null, after: null, worktree: null, request: null }, text: 'Landed in custom and pushed to origin/custom.' },
    takesBack: { commits: 3, into: 'custom', server: 'origin/custom', others: 2, seen: 'x' },
  }),
}) as Goal;

const words = `There are two main causes: the page draws only 30 times a second on a 120 Hz screen, and it stops altogether after 10 seconds with no touch.

| Measured on a 120 Hz screen | Before | After |
|---|---|---|
| Each frame | 33 ms | 16.4 ms |
| Rest with no touch | 10 seconds | 60 seconds |

To measure it yourself on this machine:

\`\`\`bash
node scripts/measure-frames.mjs --hz 120
\`\`\`

Three goals are done. One more needs your choice.`;
const row = (n: number, rest: Pick<Item, 'kind'> & { body: unknown }) => ({ itemId: `i${n}`, firstSeq: n, lastSeq: n, at: at(95) + n * 1000, turnId: n < 2 ? null : 'i2', parent: null, ...rest }) as Item;
const edit = (path: string, added: number, removed: number) => ({ path: `/Users/sam/playground/cindertrack/src/home/${path}`, how: 'edit' as const, added, removed });
export const rows: Item[] = [
  row(1, { kind: 'words', body: { who: 'person', files: [], text: 'The app stutters a little when it opens, and now and then it stalls. Find the cause and fix it all; every frame has to be under 17 ms.' } }),
  row(2, { kind: 'turn', body: { woken: false, endedAt: at(95) + 2000 + 89 * minute, how: 'done', used: { input: 0, cacheRead: 0, cacheWritten: 0, output: 0 } } }),
  row(3, { kind: 'act', body: { act: { kind: 'change', files: [edit('ring.tsx', 41, 19), edit('ring-drawing.ts', 58, 22), edit('sleep.ts', 4, 3), edit('ring.test.tsx', 187, 6)] }, state: 'ok', endedAt: at(8) } }),
  row(4, { kind: 'act', body: { act: { kind: 'run', command: 'npm test' }, state: 'ok', output: { text: '49 tests passed', exitCode: 0 }, endedAt: at(7) } }),
  row(5, { kind: 'words', body: { who: 'agent', files: [], text: words } }),
];

const way = {
  level: 'thorough', wants: ['tests', 'read', 'tried'], readFrom: { lines: 200, files: 5 }, skills: { lean: true, 'try-it': true, 'read-again': true, land: true, explain: false }, delegation: { how: 'same', providers: [], atOnce: 3 },
  workflow: null, workflows: [], caps: { goal: 0.02, chat: 0.08 }, goals: true, surfaces: true, holds: true, goOnAfter: null, climbs: false, landing: { how: 'merge-push', into: 'custom', after: 'npm run build' }, tests: 'npm test',
} satisfies Partial<SettingsAnswer['values']>;
const agent = (id: string, label: string, models: string[], installed = true, signedIn = true) => ({
  id, label, own: null, state: 'known', trouble: null, at: now, installed, version: '2.1', signedIn: installed ? signedIn : null, account: null, toDo: installed && signedIn ? null : { command: installed ? `${id} login` : `npm install -g ${id}` },
  abilities: { steer: true, now: true, takesBack: true, resume: true, branch: true, cutBack: true, images: true, changeInChat: true, fold: true, nativeGoal: false, permissions: ['ask', 'edits', 'auto', 'free', 'fenced'], asks: ['permission', 'question'], ownHelpers: 'none', skills: 'per-chat', tools: 'mcp', signOut: `${id} logout`, ...(id === 'claude' && { beginsAs: true, suggests: true, notesAhead: true, sharesTerminal: true }) },
  models: models.map((model, rank) => ({ id: model, label: model, efforts: ['low', 'medium', 'high'], defaultEffort: 'high', fast: false, context: 200_000, rank })), start: { ...options, model: models[0] ?? null }, chosen: { all: {}, project: null },
});

const command = (name: string, note: string, hint: string | null = null, whose?: AgentCommand['whose']): AgentCommand => ({ name, note, hint, ...(whose && { whose }) });
const commands = [
  command('write-changelog', 'Write new lines for CHANGELOG.md from the commits since the last release, grouped by features and fixes, in the words of the people who use it.', '[from-version]', 'project'), command('measure-home', 'Measure each frame of the home page', null, 'project'),
  command('review-pr', 'Read a pull request from start to finish, run its tests in a folder of its own and write comments file by file. Use it when somebody asks for a look before merging, not for changes that are not pushed yet.', '<number> [--quick] [--only=<folder>]', 'person'), command('translate', 'Translate the open file, keeping code and names as they are', '<language>', 'person'),
  command('compact', 'Shorten the conversation to make room in the context', '<more notes>'), command('context', 'What the context is being used for'), command('init', 'Create a CLAUDE.md that describes the project'), command('model', 'Change the model', '<model>'),
  command('superpowers:brainstorming', 'Ask about intent and requirements before building'), command('superpowers:finishing-a-development-branch', 'Choose how a finished branch gets into the main one'), command('superpowers:writing-plans', 'Write a plan of many steps before changing code'),
];

export interface Scene { layout: string; look: string; name: string; palette?: string; shape?: string; startScene?: string; language?: string }

/** What the core would answer. A changed setting is kept, so that a page can change it and see it. */
export function answers({ layout, look, name, palette = 'cinder', shape = 'cinder', startScene = 'none', language = 'en' }: Scene): (address: string, body: unknown) => unknown {
  const isFirst = name === 'first' || name === 'first-folder';
  let values: SettingsAnswer['values'] = {
    ...way, checkMinutes: 20, setup: null, cleanup: null, creditLines: false, openIn: '', htmlIn: 'app', keepAwake: 'working', tellNewer: true, language, layout: layout as 'inline', colours: look as 'night', palette: palette as 'cinder', shape: shape as 'cinder', startScene: startScene as 'none', agentsDrawn: 'coal', 'text-size': 'normal', 'talk-size': 'normal', 'talk-space': 'normal', 'talk-width': 'normal', 'font-app': '', 'font-talk': '', 'font-code': '', 'code-size': 'small', 'code-lines': true, 'code-wrap': false, usageAtFoot: 'chat', sendWith: 'enter', vimKeys: false, keys: {}, suggestNext: false, thoughts: false, ringsHidden: false, ringsFor: { asks: true, ready: true, failed: true, done: false }, goOnAfterLimit: true, foldEarly: true, foldFrom: 200_000, notesAhead: false, tidyAfter: 'never', tidyLanded: false, agentsReadShells: false, agentsChats: 'off', agentsChatsWide: false, agentsShells: false, agentsBrowser: false, agentsLook: false, agentsSimulator: false, agentsScreen: 'asked', treesIn: '', branchNames: 'goal/{name}', helpersOnStop: 'stop', nameChats: true, namedBy: null,
  };
  let changed: string[] = [];
  return (address, body) => {
    const [path] = address.split('?');
    if (path === '/api/door') return { door: 'show', now: Date.now() };
    if (path === '/api/agent-files/as') return { all: address.includes('agent=claude') ? [{ name: 'reviewer', about: 'Reads a change again and looks for bugs before merging', side: 'project' }, { name: 'write-docs', about: 'Writes the README and release notes', side: 'person' }, { name: 'impeccable-manual-edit-applier', about: 'Applies leased live manual copy-edit batches to the source, one after the other, and returns what came of each. Never for anything that is not such a batch.', side: 'person' }] : [] };
    if (path === '/api/settings') {
      const { set = {}, project } = (body ?? {}) as { set?: object; project?: string };
      values = { ...values, ...set };
      changed = [...changed, ...Object.keys(set)];
      return { values, own: project || address.includes('project=') ? changed : [], all: values, first: values, perProject: [], skills: [], costs: {}, helpersLeftOn: [], moved: null };
    }
    if (path === '/api/house') return { version: '2.0.0', first: isFirst, language, layout, colours: look, computer: { name: 'studio', system: 'mac', home: '/Users/sam' }, device: { id: 'd', name: 'Chrome' }, person: 'Sam' };
    // Nothing is known here yet; the folder that is taken is one of ours.
    if (path === '/api/projects' && name === 'first-folder') return body ? { project: { ...projects.find(({ id }) => id === 'aurora-shop')!, chats: 0, lastAt: null } } : { projects: [], clones: [] };
    if (path === '/api/projects') {
      const seen = isFirst ? { 'aurora-shop': [12, 26], cindertrack: [31, 49], 'pocket-notes': [4, 9 * 24 + 1] } : Object.fromEntries(projects.map(({ id }, n) => [id, [4, n + 1]]));
      return { projects: Object.entries(seen).map(([id, [count, hours]]) => ({ ...projects.find((one) => one.id === id)!, chats: count, lastAt: at(hours! * 60) })), clones: [] };
    }
    if (/^\/api\/projects\/[^/]+$/.test(path!)) return { folder: '/x', missing: false, repository: true, branch: 'main', changed: 4, busy: null };
    if (/^\/api\/agents\/\w+\/commands$/.test(path!)) return { commands };
    if (path?.startsWith('/api/agents')) return { agents: [agent('claude', 'Claude', ['Opus 5.6', 'Sonnet 5.6', 'Haiku 5']), agent('codex', 'Codex', ['GPT-6'], true, !isFirst), ...(isFirst ? [agent('pi', 'Pi', [], false), agent('opencode', 'OpenCode', [], false), agent('cursor', 'Cursor', [], false)] : [agent('pi', 'Pi', ['DeepSeek V4.1']), agent('gemini', 'Gemini', ['Gemini 4 Neon'])])], first: 'claude', presets: [{ id: 'p1', name: 'Close read', note: 'Read large changes again', adapter: 'codex', model: 'GPT-6', effort: 'high', permission: 'read' }, { id: 'p2', name: 'Quick fix', note: '', adapter: 'claude', model: 'Haiku 5', effort: 'low', permission: 'edits' }, { id: 'p3', name: 'Try the old model', note: '', adapter: 'claude', model: 'opus-1', effort: null, permission: 'ask', gone: 'model' }] };
    if (path === '/api/plan') return { agents: [{ adapter: 'claude', label: 'Claude', held: [], meters: [{ id: 'five_hour', span: '5h', only: null, share: 0.2, resetsAt: now + 90 * minute, blocked: false, at: now }, { id: 'week', span: 'week', only: null, share: 0.3, resetsAt: now + 4000 * minute, blocked: false, at: now }] }] };
    if (/^\/api\/chats\/\w+\/goals$/.test(path!)) return { level: 'thorough', used: 0.031, cap: 0.08 };
    const goalId = /^\/api\/goals\/(\w+)$/.exec(path!)?.[1];
    const line = goals.find(({ id }) => id === goalId);
    if (line) return wholeGoal(line);
    if (path === '/api/folders') return { path: '/Users/sam', parent: '/Users', home: '/Users/sam', repository: false, projectId: null, more: false, folders: ['Desktop', 'Documents', 'playground'].map((one) => ({ name: one, path: `/Users/sam/${one}`, hidden: false, repository: false, closed: false, projectId: null })) };
    return moreAnswers(address, body);
  };
}

/** Nobody works and nobody waits. */
const quiet = chats.map((chat): ChatLine => ({ ...chat, state: 'resting', since: null, doing: null }));

/** A line to a core that is not there. `window.world` tells it what to say next. */
export function socketOf({ name }: Scene): () => WebSocket {
  const isFirst = name === 'first' || name === 'first-folder';
  let isDown = name === 'no-core';
  let open: (WebSocket & { say(frame: ServerFrame): void }) | null = null;
  const did: ClientFrame[] = [];
  Object.assign(window, { world: { did, say: (frame: ServerFrame) => open?.say(frame), cut: () => { isDown = true; open?.onclose?.(new CloseEvent('close')); }, mend: () => { isDown = false; } } });
  return () => {
    const mine = { readyState: 0, onopen: null, onmessage: null, onclose: null, close() {}, send: (text: string) => hear(JSON.parse(text)), say: (frame: ServerFrame) => mine.onmessage?.(new MessageEvent('message', { data: JSON.stringify(frame) })) } as unknown as WebSocket & { say(frame: ServerFrame): void };
    const hear = (frame: ClientFrame) => {
      did.push(frame);
      if (frame.type === 'hello') mine.say(name === 'signed-out' ? { type: 'bye', error: { code: 'signed-out', text: '' } } : { type: 'lists', whole: true, projects, chats: isFirst ? [] : name === 'quiet' ? quiet : name === 'busy' ? chats.map((one) => (one.id === 'smooth' ? { ...one, state: 'working' as const } : one)) : chats, goals: isFirst ? [] : name === 'plain' ? goals.filter((one) => one.leadChatId !== 'smooth') : goals, gone: [] });
      if (frame.type === 'watch') mine.say({ type: 'rows', chatId: frame.chatId, cursor: { epoch: 0, seq: 40 }, reset: true, items: rowsOf[frame.chatId] ?? rows });
      if (frame.type === 'do') mine.say({ type: 'did', id: frame.id });
    };
    setTimeout(() => {
      if (isDown) return mine.onclose?.(new CloseEvent('close'));
      open = mine;
      Object.assign(mine, { readyState: 1 });
      mine.onopen?.(new Event('open'));
    });
    return mine;
  };
}
