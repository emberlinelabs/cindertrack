// Three agents that do what `told.ts` says, under the names and marks of real ones. Beside what the scripted agent does, they write the files they
// say they change, let time pass, and heed what they were answered.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { hasAccounts } from '../../adapters/accounts.ts';
import { acpAdapter as realAcp } from '../../adapters/acp/index.ts';
import { aboutOf, type Profile } from '../../adapters/acp/profile.ts';
import { about as aboutClaude } from '../../adapters/claude/about.ts';
import { about as aboutCodex } from '../../adapters/codex/about.ts';
import type { About, Adapter, ModelChoice } from '../../adapters/contract.ts';
import { about as aboutPi } from '../../adapters/pi/about.ts';
import { scriptedAdapter, type Script, type Step } from '../../adapters/testkit/scripted.ts';
import type { AgentEvent, FileChange } from '../../protocol/events.ts';

/** `after`: so many seconds pass first. `if`: only when the last answer was this one. A change has the whole `text` of a file, null to delete it. */
export type Told = Exclude<Step, { type: 'act' }> | (Omit<Extract<AgentEvent, { type: 'act' }>, 'act'> & { act: unknown });
export type Line = Told & { after?: number; if?: string };
/** By the message it answers, word for word or, between two "/", as a pattern. */
export type Book = Record<string, Line[]>;

const environment = process.env;
function pass(seconds: number): void {
  const file = environment.CINDERTRACK_DEMO_CLOCK!;
  // Never past the moment it really is.
  const away = Math.min(0, Number(readFileSync(file, 'latin1')) + seconds * 1000);
  // Over what stands there: whoever reads meanwhile finds a whole number.
  writeFileSync(file, String(away).padEnd(16), { flag: 'r+' });
}

function write(folder: string, scratch: string, name: string, text: string | null): FileChange {
  const file = path.join(folder, name);
  const before = path.join(scratch, 'before');
  const after = path.join(scratch, 'after');
  const isNew = !existsSync(file);
  writeFileSync(before, isNew ? '' : readFileSync(file));
  writeFileSync(after, text ?? '');
  let diff = '';
  try {
    execFileSync('git', ['diff', '--no-index', '--no-color', before, after]);
  } catch (error) {
    // It ends with 1 where something is different.
    diff = String((error as { stdout: Buffer }).stdout).replace(/^[^]*?(?=^@@)/m, '');
  }
  if (text === null) rmSync(file, { force: true });
  else {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  const count = (sign: string) => diff.split('\n').filter((line) => line.startsWith(sign)).length;
  return { path: file, how: text === null ? 'delete' : isNew ? 'new' : 'edit', diff, added: count('+'), removed: count('-') };
}

/** `"{in 0.05}"`: the time so many hours after the chat began. In what the world itself brings along they count from its own beginning (`world.ts`). */
const read = (): Book => JSON.parse(readFileSync(environment.CINDERTRACK_DEMO_BOOK!, 'utf8').replace(/"\{in ([\d.]+)\}"/g, (_, hours) => String(Math.round(Date.now() + Number(hours) * 3_600_000))));
const inBook = (book: Book): Script =>
  new Proxy(book, {
    get: (_, text) => typeof text === 'string' && (book[text] ?? Object.entries(book).find(([key]) => /^\/.*\/$/.test(key) && new RegExp(key.slice(1, -1)).test(text))?.[1]),
  }) as Script;

/** Signed out is a file in the made-up home. Their real commands would sign out whoever runs this world on their own computer. */
const outOf = (id: string) => `.signed-out-${id}`;
const signsOut = ({ id, label }: About) => `touch ~/${outOf(id)}; echo Signed out of ${label}`;

function agent(about: About, version: string, models: ModelChoice[], signOut: string | false): Adapter {
  const its = scriptedAdapter();
  const isIn = () => !existsSync(path.join(environment.HOME!, outOf(about.id)));
  return {
    ...its,
    ...about,
    abilities: { ...its.abilities, signOut },
    answerOnce: undefined,
    find: async () => ({ installed: true, version, path: `/usr/local/bin/${about.id}`, signedIn: isIn(), toDo: isIn() ? null : { command: `rm ~/${outOf(about.id)}; echo Signed in to ${about.label}` } }),
    models: async () => models,
    open(start, tell) {
      const scratch = start.scratch!;
      mkdirSync(scratch, { recursive: true });
      let answer = '';
      return scriptedAdapter(inBook(read())).open(start, (told) => {
        const { after, if: only, ...event } = told as AgentEvent & { after?: number; if?: string };
        if (event.type === 'ask-over') answer = answered(event.answer);
        if (only !== undefined && only !== answer) return;
        if (after) pass(after);
        if (event.type === 'words' && event.who === 'agent' && event.full) event.full = event.full.replaceAll('{answer}', answer);
        if (event.type === 'act' && event.act.kind === 'read') event.act.path = path.join(start.folder, event.act.path);
        if (event.type === 'act' && event.act.kind === 'change')
          event.act.files = (event.act.files as (FileChange & { text: string | null })[]).map(({ text, ...file }) => (event.state === 'ok' ? write(start.folder, scratch, file.path, text) : { ...file, path: path.join(start.folder, file.path) }));
        tell(event);
      });
    },
  };
}
function answered(answer: Extract<AgentEvent, { type: 'ask-over' }>['answer']): string {
  if (answer?.kind === 'choice') return answer.choiceId;
  if (answer?.kind === 'replies') return Object.values(answer.replies).flatMap(({ options, text }) => [...options, ...(text ? [text] : [])]).join(', ');
  return answer ? answer.kind : 'none';
}

const model = (id: string, label: string, rank: number): ModelChoice => ({ id, label, efforts: ['low', 'medium', 'high'], defaultEffort: 'medium', fast: false, context: 200_000, rank });
export const claude: Adapter = {
  ...agent(aboutClaude, '2.4.0', [model('sonnet', 'Sonnet', 1), model('opus', 'Opus', 2)], signsOut(aboutClaude)),
  // Nobody is asked whether it knows a key.
  credits: { answer: 32_000, grows: 25_000, pages: { keys: 'https://agent.example/keys', bill: 'https://agent.example/bill', about: 'https://agent.example/credits' }, check: async () => {} },
};
const codexOwn = agent(aboutCodex, '1.8.0', [model('gpt-mini', 'GPT mini', 1), model('gpt', 'GPT', 2)], signsOut(aboutCodex));
/** Another account is signed in by a file in its folder, and never by the real program. */
export const codex: Adapter = {
  ...codexOwn,
  signIn: `sh -c 'echo mai@harbour.example > "\${CODEX_HOME:?}/who"; echo Signed in'`,
  async find(given) {
    const found = await codexOwn.find(given);
    if (!given.CODEX_HOME?.includes(`${path.sep}accounts${path.sep}`)) return found;
    const file = path.join(given.CODEX_HOME, 'who');
    const account = existsSync(file) ? readFileSync(file, 'utf8').trim() : null;
    return { ...found, signedIn: account !== null, account };
  },
};
export const pi = agent(aboutPi, '0.9.0', [model('local', 'Local', 1)], 'pi auth logout <provider>');

/** One that can have several accounts: who is signed in stands in a file of the home it is started with, and so does how much of the plan is used. */
export const whoFile = '.gemini/who';
const whoIn = ({ HOME }: NodeJS.ProcessEnv): string[] => { const file = path.join(HOME!, whoFile); return existsSync(file) ? readFileSync(file, 'utf8').trim().split(' ') : []; };
export const signsInAs = (who: string, used: number): string => `mkdir -p .gemini; echo ${who} ${used} > ${whoFile}`;
const byHome: Pick<Adapter, 'signIn' | 'find' | 'readLimits'> = {
  signIn: `sh -c 'cd; ${signsInAs('mai@harbour.example', 0.12)}; echo Signed in'`,
  async find(given) { const [account = null] = whoIn(given); return { installed: true, version: '1.6.7', path: '/usr/local/bin/agy', signedIn: account !== null, account, toDo: null }; },
  async readLimits(given) {
    const used = Number(whoIn(given)[1] ?? 0);
    return { limits: [['Gemini Models', used], ['Claude and GPT models', used / 2]].flatMap(([pool, share]) => [['5h', 2], ['7d', 80]].map(([span, hours]) => ({ id: `${pool}:${span}`, share: span === '5h' ? Number(share) / 2 : Number(share), resetsAt: Date.now() + Number(hours) * 3_600_000, blocked: false }))) };
  },
};

/** Only where the world is opened with `more`: two that speak ACP. The others stay as they are, and not installed. */
const more: Record<string, [version: string, model: ModelChoice]> = { opencode: ['2.1.0', model('glm', 'GLM', 1)], antigravity: ['1.3.0', model('gemini', 'Gemini', 1)] };
export function acpAdapter(profile: Profile): Adapter {
  const its = more[profile.id];
  if (!its) return realAcp(profile);
  const adapter = agent(aboutOf(profile), its[0], [its[1]], false);
  return hasAccounts(profile.id) ? { ...adapter, ...byHome } : adapter;
}
