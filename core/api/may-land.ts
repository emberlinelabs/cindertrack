import type { Landing } from '../../protocol/goals.ts';
import { Refusal } from '../refusal.ts';

/** What a landing touches besides the goal's own branch. */
const touches: Record<Landing['how'], ('branch' | 'server')[]> = {
  commit: [], merge: ['branch'], 'pull-request': ['server'], 'merge-push': ['branch', 'server'],
};

/** Whether a program may land so in a project that lands its goals as `own`: nothing may be touched that the project leaves alone. `push`: its key may send to the server all the same. */
export const mayLand = (how: Landing['how'], own: Landing['how'], push: boolean): boolean =>
  touches[how].every((one) => touches[own].includes(one) || (one === 'server' && push));

export function insistLand(how: Landing['how'], own: Landing['how'], push: boolean): void {
  if (mayLand(how, own, push)) return;
  const could = (Object.keys(touches) as Landing['how'][]).filter((one) => mayLand(one, own, push)).map((one) => `"${one}"`).join(', ');
  throw mayLand(how, own, true)
    ? new Refusal(403, 'may-not-push', `This project does not push, and this key may not push either. "land" can be: ${could}. The person can make a key that may push.`)
    : new Refusal(403, 'may-not-merge', `This project lands its goals by "${own}". "land" can be: ${could}.`);
}
