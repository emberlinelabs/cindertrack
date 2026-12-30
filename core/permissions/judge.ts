import path from 'node:path';

import { isClosed as liesClosed } from '../../adapters/closed.ts';
import { isGuarded, realPlace } from '../../adapters/guarded.ts';
import type { Closed } from '../../protocol/commands.ts';
import { beginsMark, isBeginning, type Act, type Answer, type Ask } from '../../protocol/events.ts';
import type { OwnRule } from '../../protocol/services.ts';
import { isQuietAt } from '../git/programs.ts';
import type { Chat } from '../store/chats.ts';
import type { Store } from '../store/open.ts';
import { beginningOf, begins, reachesTooFar, staysWithin, wordsOfRule } from './beginning.ts';
import { onlyReads } from './reads.ts';
import { anyPartsOf, commandOf, nameOf, partsOf } from './shell.ts';

/**
 * Answers for the person what they have answered already. Every question of every agent comes by here before it is written down: what a rule of
 * the person refuses is refused; then what one wants to be asked about is asked; then what one allows goes, and in "Ask first" what only
 * reads inside the project. All else waits for the person. An agent that does not ask, as in "Never ask", never comes here.
 */

type Permission = Extract<Ask, { kind: 'permission' }>;
type Room = Pick<Chat, 'id' | 'projectId' | 'adapter' | 'folder' | 'options'>;
export type Judge = ReturnType<typeof judgeOn>;

/** What an agent is told whose command a rule refuses. */
export const refusedBy = (rule: string): string => `A rule of the person refuses this: "${rule}". Do not look for another way to do it. If you need it, say so and go on without it.`;
/** A rule that speaks of a command. */
export interface Ruled { how: 'refuse' | 'ask'; text: string; /** When it was written. */ at: number }

/** What an agent may send with a call without changing what it does. A field nobody knows here is for the person to look at. */
const harmless = new Set(['command', 'cmd', 'CommandLine', 'description', 'title', 'timeout', 'cwd', 'workdir', 'Cwd', 'run_in_background', 'sandbox', 'item', 'kind']);

/** The words of a command as a rule may mean them: with the options left out that stand before what it does (`git -C x push`). */
function formsOf(words: string[], depth = 0): string[][] {
  if (!words[1]?.startsWith('-') || depth > 5) return [words];
  return [words, ...formsOf([words[0]!, ...words.slice(2)], depth + 1), ...formsOf([words[0]!, ...words.slice(3)], depth + 1)];
}
/** Whether a rule speaks of this command, wherever in the line it stands. */
const speaksOf = (rule: string[], line: string): boolean =>
  anyPartsOf(line).some(([program, ...rest]) => formsOf([nameOf(program), ...rest]).some((words) => begins(words, [nameOf(rule[0]), ...rule.slice(1)])));
/** Its words stand there in their order, with others between them: then nobody but the person says that it is not meant. */
function mayMean(rule: string[], words: string[]): boolean {
  let at = 0;
  for (const word of words) if (at < rule.length && nameOf(word) === nameOf(rule[at])) at++;
  return at === rule.length;
}

/** `src/`, `*.env`, `docs/**\/a.md`, `~/notes`: a file, or a folder with all below it; `*` for a part of a name, `**` for folders. */
function patternOf(text: string, project: string, home: string): RegExp {
  const named = text.replace(/^~(?=\/|$)/, home).replace(/\/+$/, '') || '.';
  // One without a "/" is meant in every folder, as in a `.gitignore`.
  const whole = path.isAbsolute(named) ? path.normalize(named) : named.includes('/') || named === '.' ? path.join(project, named) : `${project}/**/${named}`;
  const quoted = whole.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/|\*\*|\*|\?/g, (sign) => ({ '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*' })[sign] ?? '[^/]');
  // Many disks do not tell large letters from small ones. To say no to one more costs a question, and a yes is held against the real place too.
  return new RegExp(`^${quoted}(?:/|$)`, 'iu');
}

const filesOf = (act: Act): string[] => (act.kind === 'change' ? act.files.flatMap(({ path, from }) => (from ? [path, from] : [path])) : act.kind === 'read' ? [act.path] : []);

/** All in an act that may name a place. What a script reads or a variable holds, nobody sees here. */
function namesIn({ act, fields }: Permission): string[] {
  const whole = [...filesOf(act), ...(act.kind === 'search' ? [act.where] : act.kind === 'run' ? [act.folder] : []), ...fields.map(({ value }) => value)];
  // What a change writes may speak of any file, and touches only its own.
  const texts = act.kind === 'change' || act.kind === 'read' ? [] : [...(act.kind === 'run' ? [act.command, ...anyPartsOf(act.command).flat()] : [JSON.stringify(act)]), ...fields.map(({ value }) => value)];
  // The file may stand right behind the letter of its option: `-f.env`.
  const words = texts.flatMap((text) => text.replace(/\\[nrt]/g, ' ').split(/[\s"'`=()<>|;&,:{}@\\]+/)).flatMap((word) => [word, word.replace(/^-\w/, '')]);
  // No disk has a file with a longer name.
  return [...new Set([...whole, ...words])].filter((one): one is string => Boolean(one) && !one!.includes('\n') && one!.split('/').every((part) => part.length <= 255));
}

export function judgeOn({ store, home, closed = [], forGoal = () => false }: { /** The person has said yes to exactly this for the goal this chat works on. */ forGoal?(chatId: string, act: Act): boolean;  store: Pick<Store, 'rules' | 'asks'>; /** The person's home folder. */ home: string; /** Our own data (`../closed.ts`). */ closed?: readonly Closed[] }) {
  const rulesFor = (projectId: string, how: OwnRule['how'], of: OwnRule['of']) => store.rules.list().filter((rule) => rule.how === how && rule.of === of && (rule.projectId === null || rule.projectId === projectId));
  const wordsFor = (projectId: string, how: OwnRule['how']) => rulesFor(projectId, how, 'command').flatMap(({ text, at }) => { const words = wordsOfRule(text); return words ? [{ text, at, words }] : []; });

  /** A rule of this kind that speaks of the act, in the person's words. */
  function speaks({ projectId, folder }: Room, act: Act, how: 'refuse' | 'ask'): string | null {
    if (act.kind === 'run') return wordsFor(projectId, how).find(({ words }) => speaksOf(words, act.command))?.text ?? null;
    const files = filesOf(act).flatMap((file) => { const place = path.resolve(folder, file); return [place, realPlace(place) ?? place]; });
    return files.length === 0 ? null : rulesFor(projectId, how, 'file').find(({ text }) => [folder, realPlace(folder) ?? folder].some((root) => files.some((file) => patternOf(text, root, home).test(file))))?.text ?? null;
  }
  /** Asked of each file a search would open, so what the rules say is made ready once. */
  function isClosed({ projectId, folder }: Room): (place: string) => boolean {
    const rules = (['refuse', 'ask'] as const).flatMap((how) => rulesFor(projectId, how, 'file'));
    const patterns = [...new Set([folder, realPlace(folder) ?? folder])].flatMap((root) => rules.map(({ text }) => patternOf(text, root, home)));
    return (place) => patterns.length > 0 && [place, realPlace(place) ?? place].some((file) => patterns.some((pattern) => pattern.test(file)));
  }

  function allows(room: Room, { act, fields }: Permission): boolean {
    const { projectId, adapter, folder } = room;
    if (act.kind === 'run') {
      const words = commandOf(act.command)?.words;
      if (!words || !staysWithin(words) || !fields.every(({ name }) => harmless.has(name)) || !isInside(folder, act.folder ?? folder)) return false;
      if (['refuse', 'ask'].some((how) => wordsFor(projectId, how as 'ask').some((rule) => mayMean(rule.words, words)))) return false;
      const given = store.asks.rules().filter((rule) => isBeginning(rule.choiceId) && rule.allows && rule.projectId === projectId && rule.adapter === adapter).map(({ choiceId }) => choiceId.slice(beginsMark.length).split(' '));
      return [...given, ...wordsFor(projectId, 'allow').map((rule) => rule.words)].some((beginning) => begins(words, beginning) && !reachesTooFar(beginning));
    }
    const files = filesOf(act);
    const patterns = rulesFor(projectId, 'allow', 'file').map(({ text }) => patternOf(text, realPlace(folder) ?? folder, home));
    // Held against where it really is: a link in a folder that is allowed may lead anywhere.
    return files.length > 0 && files.every((file) => {
      const place = realPlace(path.resolve(folder, file));
      return place !== null && !isGuarded(place) && patterns.some((pattern) => pattern.test(place));
    });
  }

  /** A rule that refuses or wants to be asked may speak of a part of this line. */
  const isMeant = (projectId: string, command: string): boolean =>
    (['refuse', 'ask'] as const).some((how) => { const rules = wordsFor(projectId, how); return anyPartsOf(command).some((words) => rules.some((rule) => mayMean(rule.words, words))); });

  const isReading = (room: Room, { act, fields }: Permission): boolean =>
    act.kind === 'run' && fields.every(({ name }) => harmless.has(name)) &&
    // Where our own data lies below, as in a chat in the home folder, a search goes through it.
    !closed.some((one) => isInside(room.folder, one.folder)) &&
    onlyReads(act.command, { folder: path.resolve(room.folder, act.folder ?? '.'), project: room.folder, isClosed: isClosed(room), gitIsQuiet: isQuietAt }) &&
    !isMeant(room.projectId, act.command);

  return {
    /** Null: the person has to say. `isPassed`: it was let through, and nothing of it needs to be seen. */
    judge(room: Room, ask: Permission): { answer: Answer; isPassed: boolean } | null {
      const { permission } = room.options;
      const refused = speaks(room, ask.act, 'refuse');
      if (refused !== null) {
        const no = ask.choices.find(({ allows, lasts }) => !allows && lasts === 'once') ?? ask.choices.find(({ allows }) => !allows);
        return no ? { answer: { kind: 'choice', choiceId: no.id, note: refusedBy(refused) }, isPassed: false } : null;
      }
      const yes = ask.choices.find(({ allows, lasts }) => allows && lasts === 'once');
      if (!yes || permission === 'read' || permission === 'plan' || speaks(room, ask.act, 'ask') !== null) return null;
      const isAgreed = forGoal(room.id, ask.act) && ask.fields.every(({ name }) => harmless.has(name));
      return isAgreed || allows(room, ask) || (permission === 'ask' && isReading(room, ask)) ? { answer: { kind: 'choice', choiceId: yes.id }, isPassed: true } : null;
    },
    /**
     * No agent may say yes to it in the person's place: a rule of theirs speaks of it or may mean it, it names what is closed to agents, or it does
     * not say what it changes. Rather one question too many: a command may name a file in many ways.
     */
    isForPerson(room: Room, ask: Permission): boolean {
      const { act } = ask;
      if ((['refuse', 'ask'] as const).some((how) => speaks(room, act, how) !== null)) return true;
      if (act.kind === 'change' && (act.files.length === 0 || act.files.some(({ how, diff }) => (how === 'new' || how === 'edit') && !diff))) return true;
      const rules = (['refuse', 'ask'] as const).flatMap((how) => rulesFor(room.projectId, how, 'file'));
      if (rules.length > 0 && act.kind === 'search') return true;
      if (act.kind === 'run') {
        if (isMeant(room.projectId, act.command)) return true;
        const parts = partsOf(act.command);
        if (rules.length > 0 && (!parts || parts.some(({ hasPattern }) => hasPattern))) return true;
      }
      const isRuled = isClosed(room);
      // By the last part of its name too: a command may have gone into another folder first.
      const lastOf = (text: string) => text.split('/').findLast((part) => /[^*?.~]/.test(part));
      const byName = act.kind === 'change' || act.kind === 'read' ? [] : rules.map(({ text }) => patternOf(lastOf(text) ?? '*', '', home));
      const folder = path.resolve(room.folder, act.kind === 'run' ? (act.folder ?? '.') : '.');
      return namesIn(ask).some((name) => {
        const place = path.resolve(folder, name.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, home));
        const real = realPlace(place);
        return real === null || isGuarded(place) || isGuarded(real) || isRuled(place) || byName.some((pattern) => pattern.test(path.resolve('/', name))) ||
          liesClosed(closed, place) || closed.some((one) => name.split('/').includes(path.basename(one.folder)) && !isInside(one.folder, place));
      });
    },
    /** The question with one more answer: all commands that begin as this one does, in this project. We keep it; the agent hears "once". */
    offer(room: Room, ask: Permission): Permission {
      const { act, choices, fields } = ask;
      if (act.kind !== 'run' || ['read', 'plan'].includes(room.options.permission) || !choices.some(({ allows, lasts }) => allows && lasts === 'once')) return ask;
      // The agent has one of its own that reaches as far, in its own words.
      if (choices.some(({ allows, lasts, rule }) => allows && lasts !== 'once' && /(?:\*|…)\)?$/.test(rule ?? ''))) return ask;
      const beginning = fields.every(({ name }) => harmless.has(name)) && isInside(room.folder, act.folder ?? room.folder) ? beginningOf(act.command) : null;
      if (!beginning || (['refuse', 'ask'] as const).some((how) => wordsFor(room.projectId, how).some(({ words }) => mayMean(words, beginning) || begins(words, beginning)))) return ask;
      const rule = beginning.join(' ');
      return { ...ask, choices: [...choices, { id: beginsMark + rule, allows: true, lasts: 'project', rule: `${rule} …` }] };
    },
    /** What the agent is told in the place of an answer that only we understand. */
    asOnce(ask: Ask, answer: Answer): Answer {
      if (ask.kind !== 'permission' || answer.kind !== 'choice' || !isBeginning(answer.choiceId)) return answer;
      return { ...answer, choiceId: ask.choices.find(({ allows, lasts }) => allows && lasts === 'once')!.id };
    },
    /**
     * The rule that speaks of a command the app itself would run for the agent of this chat: such a one comes by no question of the agent. In
     * "Never ask" none holds, for there the agent runs the same without us.
     */
    ruleOn({ projectId, options: { permission } }: Pick<Chat, 'projectId' | 'options'>, command: string): Ruled | null {
      if (permission === 'free') return null;
      for (const how of ['refuse', 'ask'] as const) {
        const its = wordsFor(projectId, how).find(({ words }) => speaksOf(words, command));
        if (its) return { how, text: its.text, at: its.at };
      }
      return null;
    },
    /** The first rule that speaks of a file the app itself would read or change for the agent of a chat, by a whole path. It may lie on another computer: there `project` and `home` are too. */
    ruleOnFile({ projectId, options: { permission } }: Pick<Chat, 'projectId' | 'options'>, file: string, { project, home }: { project: string; home: string }): { how: OwnRule['how']; text: string } | null {
      if (permission === 'free') return null;
      for (const how of ['refuse', 'ask', 'allow'] as const) {
        const its = rulesFor(projectId, how, 'file').find(({ text }) => patternOf(text, project, home).test(file));
        if (its) return { how, text: its.text };
      }
      return null;
    },
    /** A rule that an agent's runner keeps for exactly these words holds no more once another one refuses them, or wants to be asked. */
    overrules: (projectId: string, words: string): boolean => (['refuse', 'ask'] as const).some((how) => wordsFor(projectId, how).some((rule) => speaksOf(rule.words, words))),
  };
}

const isInside = (folder: string, place: string): boolean => {
  const [root, real] = [realPlace(folder), realPlace(path.resolve(folder, place))];
  return root !== null && real !== null && (real === root || real.startsWith(root + path.sep));
};
