import { z } from 'zod';
import { RoundRunsSchema, ScheduleSchema, SchedulesSchema, type Schedule } from '../../protocol/rounds.ts';
import { useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Refused } from '../live/connection.ts';
import { t, type WordKey } from '../words/words.ts';

const OneSchema = z.object({ schedule: ScheduleSchema.nullable() });
export const useSchedules = () => useAnswer(SchedulesSchema, '/api/rounds');
export const addressOfOne = (id: string, more = ''): string => `/api/rounds/${encodeURIComponent(id)}${more}`;
export const useRuns = (id: string) => useAnswer(RoundRunsSchema, addressOfOne(id, '/runs'));

/** The core tells everybody that something has changed, so the answer is only for who needs its id. */
export async function send(address: string, body?: unknown): Promise<Schedule | null> {
  return (await ask(OneSchema, address, { method: 'POST', body: body ?? {} })).schedule;
}
export const remove = (id: string): Promise<unknown> => ask(z.unknown(), addressOfOne(id), { method: 'DELETE' });

const known = ['bad-cron', 'never', 'too-often', 'no-date', 'passed', 'busy', 'closing', 'no-project', 'no-goal', 'away'] as const;
/** What was refused, in the person's language where we know the reason. */
export function whyNot(error: unknown): string {
  const code = error instanceof Refused ? known.find((one) => one === error.code) : undefined;
  return code ? t(`schedule.wrong.${code}` as WordKey) : (error as Error).message;
}
