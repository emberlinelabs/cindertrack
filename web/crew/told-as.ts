// Apart from what draws it (`told.tsx`), for the message box is there before the talk.
import { orderIn } from '../../protocol/orders.ts';
import { around, t } from '../words/words.ts';

/** The names of the helpers a message of the app tells of, by the lines the core writes (`core/crew/report.ts`). None: it is another message. */
export function helpersTold({ from, text }: { from?: 'person' | 'app' | undefined; text: string }): string[] {
  if (from !== 'app' || !text.startsWith('From CinderTrack')) return [];
  return [...new Set([...text.matchAll(/^(?:\(You know this already\.\) )?From CinderTrack[^\n]*?\byour helper "([^"\n]*)" \([a-z0-9]{12}\)/gim)].map(([, name]) => name!))];
}

/** What the app said to the agent, in the words of the person who reads it, and what of it they wrote themselves; null: it is somebody's own words. */
export function toldAs(body: { from?: 'person' | 'app' | undefined; text: string }): { line: string; /** A command in it, and what stands before and after. */ around?: [string, string, string]; theirs?: string; /** The chat whose agent wrote them. */ by?: string } | null {
  if (body.from !== 'app') return null;
  const names = helpersTold(body);
  if (names.length > 0) return { line: t('crew.told', { names }) };
  const found = orderIn(body.text);
  if (!found) return null;
  const { key, values: { command, answer, id } } = found;
  const [before, after] = around(`chat.orders.${key}`, 'command');
  return { line: t(`chat.orders.${key}`, found.values), ...(command !== undefined && { around: [before, command, after] }), ...(answer && { theirs: answer }), ...(key === 'letter' && { by: id }) };
}
