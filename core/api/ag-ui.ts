import { z } from 'zod';

import type { Cursor } from '../../protocol/items.ts';
import { check } from '../http.ts';
import { Refusal } from '../refusal.ts';
import type { ApiGoal, ApiKey } from '../store/api.ts';
import type { Store } from '../store/open.ts';
import { quiet } from './events.ts';
import type { ApiGoals } from './goals.ts';
import type { View } from './view.ts';

/*
 * AG-UI 1.0 (https://docs.ag-ui.com/spec/1.0): the same goals for clients of that public protocol. A thread is a goal. A run goes until the
 * goal asks the client something, is ready or is over; the answer is the next run. What it cannot say is left out: a run that broke off
 * cannot be taken up in its middle, nothing can be written into the queue of a goal at work, and background work is not told.
 */

const name = z.string().min(1).max(200);
/** What we do not know is let fall, as the protocol asks. */
const InputSchema = z.object({
  threadId: name,
  runId: name,
  messages: z.array(z.looseObject({ id: z.string().max(200), role: z.string(), content: z.unknown().optional() })),
  resume: z.array(z.object({ interruptId: z.string(), status: z.enum(['resolved', 'cancelled']), payload: z.unknown().optional() })).optional(),
  forwardedProps: z.looseObject({ cindertrack: z.looseObject({}).optional() }).optional().catch(undefined),
});
type Input = z.infer<typeof InputSchema>;

/** The words of the person in the last message that is theirs. */
function lastOf({ messages }: Input): { id: string; text: string } | null {
  const message = messages.findLast(({ role }) => role === 'user');
  if (!message) return null;
  const { id, content } = message;
  if (typeof content === 'string') return { id, text: content };
  const parts = z.array(z.looseObject({ type: z.string(), text: z.string().optional() })).safeParse(content);
  return { id, text: (parts.data ?? []).flatMap(({ type, text }) => (type === 'text' && text ? [text] : [])).join('\n') };
}

function answerIn(payload: unknown): string {
  const text = payload && typeof payload === 'object' ? ((payload as { text?: unknown }).text ?? (payload as { answer?: unknown }).answer) : payload;
  if (!['string', 'number', 'boolean'].includes(typeof text) || String(text).trim() === '') throw new Refusal(400, 'not-understood', 'The answer to this question is a text, as the payload or in its field "text".');
  return String(text);
}

export function agUiOver({ store, goals }: { store: Store; goals: ApiGoals }) {
  const rows = store.api.goals;
  const cursorOf = (chatId: string): Cursor => {
    const { epoch = 0, seq = 0 } = store.chats.get(chatId) ?? {};
    return { epoch, seq };
  };

  async function begin(key: ApiKey, { forwardedProps }: Input, last: ReturnType<typeof lastOf>, repeatKey: string): Promise<string> {
    const wanted = forwardedProps?.cindertrack ?? {};
    const [only, ...others] = [...key.projects.map((project) => ({ project })), ...key.repositories.map((id) => ({ repository: `https://github.com/${id}` }))];
    const isNamed = 'project' in wanted || 'repository' in wanted;
    if (!isNamed && others.length > 0) throw new Refusal(400, 'no-place', 'This key opens more than one place. Name one in forwardedProps.cindertrack, as "project" or "repository".');
    if (!last) throw new Refusal(400, 'empty', 'There is no message of the user, so there is no wish.');
    return goals.begin(key, { ...(!isNamed && only), ...wanted, wish: last.text }, repeatKey);
  }

  /** What this run asks for, done. Everything that can be refused is refused here, before there is a stream. */
  async function take(key: ApiKey, input: Input): Promise<{ row: ApiGoal; from: Cursor }> {
    const last = lastOf(input);
    const repeatKey = `ag-ui ${input.threadId}`;
    const known = rows.ofRepeat(key.id, repeatKey);
    if (!known) {
      const id = await begin(key, input, last, repeatKey);
      rows.change(id, { said: last!.id });
      return { row: rows.get(id)!, from: { epoch: 0, seq: 0 } };
    }
    const from = cursorOf(known.chatId);
    const { state, question } = goals.view(key, known.id, false);
    const isNew = last !== null && last.id !== known.said;
    if (question?.for === 'you') {
      const entry = input.resume?.find(({ interruptId }) => interruptId === question.id);
      // Without an answer it is asked again.
      if (entry?.status === 'resolved') await goals.answer(key, known.id, answerIn(entry.payload), question.id);
      if (entry?.status === 'cancelled') await goals.drop(key, known.id);
    } else if (isNew) {
      if (state !== 'ready') {
        throw new Refusal(409, 'goal-state', state === 'done' || state === 'dropped' ? 'This goal is over. Begin another thread.' : 'This goal is being worked on. It takes words when it asks something or is ready.');
      }
      await goals.sendBack(key, known.id, last.text);
    }
    if (last) rows.change(known.id, { said: last.id });
    return { row: known, from };
  }

  /** Null: it goes on. */
  function endOf({ id, state: begun, wanted }: ApiGoal, view: View, ids: { threadId: string; runId: string }): object | null {
    const { state, question, why } = view;
    const finished = (outcome: object, result?: View) => ({ type: 'RUN_FINISHED', ...ids, outcome, ...(result && { result }) });
    if (question?.for === 'you') {
      const { id: interruptId, text, options, until } = question;
      return finished({ type: 'interrupt', interrupts: [{ id: interruptId, reason: 'question', message: text, responseSchema: { type: 'string' }, ...(until && { expiresAt: until }), metadata: { options } }] });
    }
    if (state === 'dropped') return begun === 'failed' && why ? { type: 'RUN_ERROR', code: 'not-begun', message: why } : finished({ type: 'cancelled' });
    const isReady = state === 'ready' && (!wanted.land || goals.stateTold(id) === 'ready');
    return state === 'done' || isReady ? finished({ type: 'success' }, view) : null;
  }

  async function* events(key: ApiKey, { threadId, runId }: Input, { id, chatId }: ApiGoal, from: Cursor, gone: AbortSignal): AsyncGenerator<object | null> {
    yield { type: 'RUN_STARTED', threadId, runId, protocolVersion: '1.0' };
    const lengths = new Map<string, number>();
    let speaking: string | null = null;
    let cursor = from;
    let shown = '';
    const hearRows = (tell: () => void) => store.onChange((change) => change.rows.some((row) => row.chatId === chatId) && tell());
    while (!gone.aborted) {
      const { heard, done } = goals.news(id, gone, hearRows);
      try {
        let isQuiet = true;
        const view = goals.view(key, id, false);
        const news = store.chats.get(chatId) ? store.rowsSince(chatId, cursor) : null;
        for (const item of news?.items ?? []) {
          if (item.kind !== 'words' || item.body.who !== 'agent' || item.parent || (news!.cursor.epoch === from.epoch && item.firstSeq <= from.seq)) continue;
          const delta = item.body.text.slice(lengths.get(item.itemId) ?? 0);
          if (!delta) continue;
          if (speaking !== item.itemId) {
            if (speaking) yield { type: 'TEXT_MESSAGE_END', messageId: speaking };
            yield { type: 'TEXT_MESSAGE_START', messageId: item.itemId, role: 'assistant' };
          }
          speaking = item.itemId;
          lengths.set(item.itemId, item.body.text.length);
          yield { type: 'TEXT_MESSAGE_CONTENT', messageId: item.itemId, delta };
          isQuiet = false;
        }
        cursor = news?.cursor ?? cursor;
        const now = JSON.stringify(view);
        if (now !== shown) {
          yield { type: 'STATE_SNAPSHOT', snapshot: view };
          shown = now;
          isQuiet = false;
        }
        const end = endOf(rows.get(id)!, view, { threadId, runId });
        if (end) {
          if (speaking) yield { type: 'TEXT_MESSAGE_END', messageId: speaking };
          return yield end;
        }
        if (isQuiet) yield null;
        await heard;
      } finally {
        done();
      }
    }
    yield { type: 'RUN_ERROR', code: 'key-over', message: 'The key is over, or CinderTrack is closing.' };
  }

  return {
    /** Refuses before there is a stream, or gives its lines. */
    async run(key: ApiKey, sent: unknown): Promise<(gone: AbortSignal) => AsyncGenerator<string>> {
      const input = check(InputSchema, sent);
      const { row, from } = await take(key, input);
      return async function* (gone) {
        for await (const event of events(key, input, row, from, gone)) yield event ? `data: ${JSON.stringify(event)}\n\n` : quiet;
      };
    },
  };
}
