import type { Act, Answer, Ask } from '../../protocol/events.ts';
import { useClock } from '../list/clock.ts';
import { moment, t } from '../words/words.ts';

type Question = Extract<Ask, { kind: 'question' }>['questions'][number];

/** What is chosen already when a question is drawn. An option nobody knows is left out, and where one is to be chosen only the first counts. */
export function suggestedIn({ suggests = [], options, many }: Question): string[] {
  const known = options.map(({ id }) => id).filter((id) => suggests.includes(id));
  return many ? known : known.slice(0, 1);
}

/** Every question but the last comes with its answer, and the last is what is pressed: then all stand there at once, and one press answers them. */
export function isOnePress(questions: Question[]): boolean {
  const last = questions.at(-1);
  return questions.length > 1 && last!.options.length > 0 && !last!.many && !last!.free && !last!.secret && last!.suggests === undefined &&
    questions.slice(0, -1).every((one) => one.suggests !== undefined && !one.secret && !one.free && one.options.every(({ picture }) => !picture) && (one.many || suggestedIn(one).length > 0));
}

/** This answer allows commands: then they have to have been seen whole. */
export const letsRun = (ask: Ask, answer: Answer): boolean =>
  ask.kind === 'question' && answer.kind === 'replies' && ask.questions.some(({ id, commands }) => commands && (answer.replies[id]?.options.length ?? 0) > 0);

/** What becomes of a question that does not wait for ever; empty: it does. */
export function useBeginning(ask: Ask): string {
  const at = ask.kind === 'question' ? ask.beginsAt : undefined;
  return useClock((now) => (at === undefined ? '' : now < at ? t('ask.beginsAt', { time: moment(at) }) : t('ask.hasBegun')));
}

/**
 * What a tool of a server calls a thing that it is to run, also as `shell_command` or `sqlQuery`.
 * shortcut: no server says which of its fields it runs, so it goes by their names; ask what the tool declares of itself once agents pass that on.
 */
const toRun = /command|cmd|sql|shell|bash|exec|script(?!ion)|(?<!en|de)code|(?:^|[^a-z])(?:js|javascript|python|sh|zsh|run|query|eval|expression|function|program|statement)s?(?:$|[^a-z])/;
const wordsOf = (name: string): string => name.replace(/([a-z])(?=[A-Z])|([A-Z])(?=[A-Z][a-z])/g, '$1$2 ').toLowerCase();
/** However deep it lies: the input of a tool is as its server wants it. */
const holdsCode = (input: unknown): boolean => typeof input === 'object' && input !== null && Object.entries(input).some(([name, value]) => toRun.test(wordsOf(name)) || holdsCode(value));
const runsSomething = (act: Act): boolean => act.kind === 'run' || (act.kind === 'other' && holdsCode(act.input));
/** One press allows it, however long its details are. A command, whoever carries it out, and a change are first seen to their end. */
export const isLight = (ask: Ask): boolean => ask.kind === 'permission' && ask.act.kind !== 'change' && !runsSomething(ask.act);
