import { z } from 'zod';
import type { RowWork as Work } from '../../protocol/git.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { useGitWay } from '../changes/changes-here.ts';
import { useAsked } from '../live/use-asked.ts';
import { Counts } from '../parts/counts.tsx';
import { facts, t } from '../words/words.ts';
import { useClock } from './clock.ts';

const WorkSchema: z.ZodType<Work> = z.object({
  lines: z.object({ added: z.number(), removed: z.number() }).nullable(),
  request: z.object({ number: z.number(), state: z.enum(['open', 'merged']), checks: z.enum(['red', 'running', 'green']).nullable(), review: z.enum(['approved', 'changes', 'asked']).nullable() }).nullable(),
});
/** Somebody may commit, or a check end, without the chat hearing of it. Only lines that are in view ask. */
const again = 3 * 60_000;

/** How a request stands, by what weighs most: a check that failed, then what a reviewer said, then what still runs. */
export function requestSays({ number, state, checks, review }: NonNullable<Work['request']>): { text: string; isWrong: boolean } {
  const how = state === 'merged' ? 'merged' : checks === 'red' ? 'red' : review === 'changes' ? 'changes' : checks === 'running' ? 'running' : review === 'approved' ? 'approved' : null;
  return { text: facts(t('row.request', { number: String(number) }), how && t(`row.${how}`)), isWrong: how === 'red' || how === 'changes' };
}

/** What a chat at rest has to show for itself: its pull request, or else the lines it changed. One of them at most. */
export function RowWork({ chat }: { chat: ChatLine }) {
  const wayOf = useGitWay({ projectId: chat.projectId, chatId: chat.id });
  const turn = useClock((now) => (document.visibilityState === 'visible' ? Math.floor(now / again) : 0));
  const { value } = useAsked(WorkSchema, wayOf('work', { chat: chat.id }), `${chat.changedAt} ${turn}`);
  if (!value) return null;
  if (value.request) {
    const { text, isWrong } = requestSays(value.request);
    return <span className="row-work" data-wrong={isWrong || undefined}><bdi>{text}</bdi></span>;
  }
  return value.lines && <span className="row-work"><Counts added={value.lines.added} removed={value.lines.removed} /></span>;
}
