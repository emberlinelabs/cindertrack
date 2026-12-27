import { useState } from 'react';
import { AgentsSchema, SettingsChangedSchema, SettingsSchema, type SettingsAnswer, type SettingsWish, type SettingValues } from '../../protocol/services.ts';
import { answerNow, putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';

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
  /** What had to change with the last change. */
  moved: Moved;
  /** Whether it was kept. */
  change(wish: Change): Promise<boolean>;
}

const addressFor = (project: string | null) => `/api/settings${project === null ? '' : `?project=${encodeURIComponent(project)}`}`;
/** One change after the other, each with what the one before has left. */
let last: Promise<unknown> = Promise.resolve();

/** The settings of a project; null: those for all. */
export function useSettings(project: string | null): SettingsHere {
  const where = addressFor(project);
  const { value: answer, error, again } = useAnswer(SettingsSchema, where);
  const [said, setSaid] = useState<{ where: string; trouble: string | null; moved: Moved }>({ where, trouble: null, moved: null });

  function change(wish: Change): Promise<boolean> {
    const mine = last.then(async () => {
      const { values } = answerNow(where) as SettingsAnswer;
      const body = { ...(typeof wish === 'function' ? wish(values) : wish), ...(project !== null && { project }) };
      const { moved, ...now } = await ask(SettingsChangedSchema, '/api/settings', { method: 'POST', body });
      putAnswer(where, now);
      setSaid({ where, trouble: null, moved });
      return true;
    }).catch((failed: Error) => {
      setSaid({ where, trouble: failed.message, moved: null });
      return false;
    });
    last = mine;
    return mine;
  }
  const isHere = said.where === where;
  return { answer, error, again, trouble: isHere ? said.trouble : null, moved: isHere ? said.moved : null, change };
}

const agentsFor = (project: string | null) => `/api/agents${project === null ? '' : `?project=${encodeURIComponent(project)}`}`;
export const useAgents = (project: string | null = null) => useAnswer(AgentsSchema, agentsFor(project));
