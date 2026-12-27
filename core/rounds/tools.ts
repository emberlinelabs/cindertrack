import { z } from 'zod';

import { faultsIn } from '../../protocol/fault.ts';
import type { Schedule } from '../../protocol/rounds.ts';
import { tool, type Answer, type Tool } from '../agent-tools/tools.ts';
import { Refusal } from '../refusal.ts';
import { wallOf } from './clock.ts';
import type { Rounds } from './rounds.ts';

const line = z.string().trim().min(1);
const InputSchema = z.object({ id: line, name: line.max(80), prompt: line.max(100_000), cron: line, at: line }).partial();

function inWords({ id, name, begins, isOn, next, proposal, zone }: Schedule): string {
  const when = begins.kind === 'clock' ? begins.cron : begins.kind === 'once' ? begins.at : begins.kind;
  const state = proposal ? 'the person has not agreed yet' : isOn ? (next[0] ? `next ${wallOf(next[0], zone)}` : 'on') : 'off';
  return `${id} "${name}": ${when} (${zone}), ${state}`;
}
const no = (text: string): Answer => ({ ok: false, text: `Nothing was done. ${text}` });

/** The one tool an agent has for work that begins by itself. It stands in the first request of its chats, so its answers say what its list does not. */
export function roundTools(rounds: Rounds): Tool[] {
  const some = z.unknown().optional();

  async function propose({ id: chatId, projectId, adapter }: { id: string; projectId: string; adapter: string }, input: z.infer<typeof InputSchema>): Promise<Answer> {
    const { id, name, prompt, cron, at } = input;
    if (Object.keys(input).length === 0) return { ok: true, text: rounds.lines(projectId).map(inWords).join('\n') || 'This project has no schedules.' };
    if (cron && at) return no('Give cron or at, not both.');
    const begins = cron ? ({ kind: 'clock', cron } as const) : at ? ({ kind: 'once', at } as const) : undefined;
    if (id && !rounds.lines(projectId).some((one) => one.id === id)) return no(`This project has no schedule ${id}.`);
    if (!id && (!name || !prompt || !begins)) return no('A new one needs a name, a prompt, and cron or at.');
    const { name: asked } = id
      ? await rounds.proposeChange(chatId, id, { ...(name && { name }), ...(prompt && { prompt }), ...(begins && { begins }) })
      : await rounds.propose(chatId, {
        projectId, adapter, name: name!, prompt: prompt!, begins: begins!, options: null, zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        opens: { kind: 'new' }, ownFolder: false, quiet: false, checkFirst: null, lateMinutes: null, cap: null, until: { kind: 'off' },
      });
    return { ok: true, text: `The person was asked about "${asked}". Nothing of it holds until they agree; do not wait for that.` };
  }

  return [
    tool({
      name: 'schedule',
      says: 'Propose a prompt to run later: cron, or at 2026-12-30T09:00. Empty: list',
      shape: z.object({ id: some, name: some, prompt: some, cron: some, at: some }),
      async run({ chat, input }): Promise<Answer> {
        const read = InputSchema.safeParse(input);
        if (!read.success) return no(faultsIn(read.error).join(' '));
        try {
          return await propose(chat, read.data);
        } catch (error) {
          if (error instanceof Refusal) return no(error.text);
          throw error;
        }
      },
    }),
  ];
}
