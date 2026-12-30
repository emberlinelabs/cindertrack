import { useState } from 'react';
import { AgentsSchema, SettingsChangedSchema, SettingsSchema, type SettingName, type SettingsAnswer, type SettingsWish, type SettingValues } from '../../protocol/services.ts';
import { tell } from '../list/way-back.ts';
import { answerNow, putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { t } from '../words/words.ts';

export type Moved = 'delegation' | 'level' | 'wants' | null;
/** What to set, reckoned from what holds at that moment: two quick presses must not undo each other. */
export type Change = SettingsWish | ((values: SettingValues) => SettingsWish);

export interface SettingsHere {
  answer: SettingsAnswer | null;
  /** Why they could not be read. */
  error: Error | null;
  again(): void;
  /** Why the last change was not kept. */
  trouble: string | null;
  /** What had to change with a change before; whoever shows it looks whether it is still so. */
  moved: Moved;
  /** Whoever has read `trouble`, or without one `moved`, puts it away. */
  hush(): void;
  /** Whether it was kept. `back`: whether it takes some settings from the person, seen from what holds when its turn comes. Then `text` tells of it, with the way back. */
  change(wish: Change, back?: (was: SettingsAnswer) => Back | null): Promise<boolean>;
}
interface Back { names: SettingName[]; text: string }

const addressFor = (project: string | null) => `/api/settings${project === null ? '' : `?project=${encodeURIComponent(project)}`}`;
let last: Promise<unknown> = Promise.resolve();
/** One change after the other, each with what the one before has left. */
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = last.then(work);
  // One that failed says so to who asked for it, and holds up nobody.
  last = mine.catch(() => {});
  return mine;
}

async function post(project: string | null, wish: SettingsWish) {
  const { moved, ...now } = await ask(SettingsChangedSchema, '/api/settings', { method: 'POST', body: { ...wish, ...(project !== null && { project }) } });
  putAnswer(addressFor(project), now);
  return { moved, now };
}

/** What is set of these, and not only followed. */
const setOf = ({ values, own }: SettingsAnswer, names: SettingName[]): string => JSON.stringify(names.map((name) => (own.includes(name) ? [values[name]] : null)));

/** What the last way back leads to, and what was set when we changed it last: then nobody else has. */
interface Held { project: string | null; names: SettingName[]; was: SettingsAnswer; now: string }
let held: Held | null = null;
const isUntouched = async ({ project, names, now }: Held): Promise<boolean> => setOf(await ask(SettingsSchema, addressFor(project)), names) === now;
const isLevelAlone = ({ set = {}, giveBack = [] }: SettingsWish): boolean => 'level' in set && Object.keys(set).length === 1 && giveBack.length === 0;

/** Brings all of it back as it was, unless somebody has changed some of it since. */
async function bringBack(to: Held): Promise<void> {
  if (!(await isUntouched(to))) throw new Error(t('settings.changedSince'));
  const { project, names, was } = to;
  const mine = names.filter((name) => was.own.includes(name));
  // A set of one's own is no level the core takes: it is one again by its parts.
  const set = mine.filter((name) => name !== 'level' || was.values.level !== 'own').map((name) => [name, was.values[name]]);
  await post(project, { set: Object.fromEntries(set), giveBack: names.filter((name) => !mine.includes(name)) });
}

/** The settings of a project; null: those for all. */
export function useSettings(project: string | null): SettingsHere {
  const where = addressFor(project);
  const { value: answer, error, again } = useAnswer(SettingsSchema, where);
  const [said, setSaid] = useState<{ where: string; trouble: string | null; moved: Moved }>({ where, trouble: null, moved: null });
  const hush = () => setSaid((now) => (now.trouble === null ? { ...now, moved: null } : { ...now, trouble: null }));

  function change(wish: Change, back?: (was: SettingsAnswer) => Back | null): Promise<boolean> {
    // The same reason twice is said twice.
    setSaid((now) => ({ ...now, trouble: null }));
    const say = (trouble: string | null, moved: Moved) => setSaid((now) => ({ where, trouble, moved: moved ?? (now.where === where ? now.moved : null) }));
    return inTurn(async () => {
      const was = answerNow(where) as SettingsAnswer;
      const body = typeof wish === 'function' ? wish(was.values) : wish;
      // Whoever goes on from level to level, as the arrow keys do, still comes back to what the first one took.
      const goesOn = held?.project === project && isLevelAlone(body) && (await isUntouched(held)) ? held : null;
      const { moved, now } = await post(project, body);
      say(null, moved);
      if (goesOn) goesOn.now = setOf(now, goesOn.names);
      const taken = back?.(was);
      if (taken) {
        const to = held = { project, names: taken.names, was, now: setOf(now, taken.names) };
        tell(() => taken.text, () => inTurn(() => bringBack(to)));
      }
      return true;
    }).catch((failed: Error) => {
      say(failed.message, null);
      return false;
    });
  }
  const isHere = said.where === where;
  return { answer, error, again, trouble: isHere ? said.trouble : null, moved: isHere ? said.moved : null, hush, change };
}

const agentsFor = (project: string | null) => `/api/agents${project === null ? '' : `?project=${encodeURIComponent(project)}`}`;
export const useAgents = (project: string | null = null) => useAnswer(AgentsSchema, agentsFor(project));
