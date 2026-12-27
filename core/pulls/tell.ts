import type { Check, NoHub, Request } from '../../protocol/git.ts';
import type { PullRemark } from '../../protocol/pulls.ts';
import { order } from '../../protocol/orders.ts';
import { ofStranger } from '../git/requests.ts';
import { framed } from '../rounds/events.ts';
import { logOf } from './read.ts';

/** Of all logs together; the frame takes 20,000 signs. */
const mostLog = 18_000;
const mostChecks = 5;

/** For an agent that is followed until the checks pass: only a push makes them run again. */
const thenPush = ' Then commit it and push the branch: you are told if checks still fail. Do not merge, and do not answer on GitHub.';

/** What an agent is told of the checks that fail, each with the end of its log. */
export async function checksText(folder: string, { number, commit }: Pick<Request, 'number' | 'commit'>, failing: Check[], { watched = false } = {}): Promise<string> {
  const some = failing.slice(0, mostChecks);
  const parts: string[] = [];
  for (const check of some) {
    const log = await logOf(folder, check, Math.floor(mostLog / some.length));
    parts.push(`Check "${ofStranger(check.name, 200)}"${check.address ? ` ${check.address}` : ''}\n${log ? `The end of its log:\n${log}` : 'Its log cannot be read from here.'}`);
  }
  if (failing.length > some.length) parts.push(`${failing.length - some.length} more fail: ${failing.slice(mostChecks).map(({ name }) => ofStranger(name, 200)).join(', ')}`);
  return order('checks', { number: String(number), more: `${watched ? thenPush : ''} They ran at commit ${commit.slice(0, 12)}.\n\n${framed(parts.join('\n\n'))}` });
}

/** What an agent is told of the remarks of a review. */
export function remarksText({ number }: Pick<Request, 'number'>, remarks: PullRemark[], { watched = false } = {}): string {
  const parts = remarks.map(({ path, line, said }) => `${path === null ? 'About all of it' : `${path}${line === null ? '' : `:${line}`}`}\n${said.map(({ author, text }) => `${ofStranger(author, 100)}: ${text}`).join('\n')}`);
  return order('remarks', { number: String(number), more: `${watched ? thenPush : ''}\n\n${framed(parts.join('\n\n'))}` });
}

export const isHub = <T extends { state: string }>(answer: T | NoHub): answer is NoHub => ['no-gh', 'signed-out', 'elsewhere', 'failed'].includes(answer.state);
