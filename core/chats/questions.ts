import { isDeepStrictEqual } from 'node:util';

import type { RunnerCommand } from '../../protocol/commands.ts';
import type { AgentEvent, Answer, Ask } from '../../protocol/events.ts';
import { withoutSecrets } from '../../protocol/secret.ts';
import type { AskRow } from '../store/asks.ts';
import type { Telling } from '../store/outbox.ts';
import { sayOn, type Trouble, type Voice } from './queue.ts';
import { refuse } from './refuse.ts';

/** An answer that does not fit would count as the first one, and the agent would wait for ever. */
function fits(ask: Ask, answer: Answer): boolean {
  if (ask.kind === 'permission') return answer.kind === 'choice' && ask.choices.some(({ id }) => id === answer.choiceId);
  if (ask.kind === 'plan' || ask.kind === 'form') return answer.kind === ask.kind;
  return answer.kind === 'replies' && Object.entries(answer.replies).every(([id, { options }]) => {
    const question = ask.questions.find((one) => one.id === id);
    return question && options.every((option) => question.options.some((one) => one.id === option));
  });
}

/** A sentence for each case: no language can put "allowed" into another one. */
function whoWasFirst({ ask, answer, by: device }: AskRow): string {
  const by = device ?? 'Somebody else';
  if (answer?.kind === 'plan') return answer.agreed ? `${by} was first and agreed to the plan.` : `${by} was first and sent the plan back.`;
  if (answer?.kind === 'form') return answer.sent ? `${by} was first and filled it in.` : `${by} was first and sent nothing.`;
  if (answer?.kind === 'choice' && ask.kind === 'permission') {
    const allows = ask.choices.find(({ id }) => id === answer.choiceId)?.allows;
    return allows ? `${by} was first and allowed it.` : `${by} was first and refused it.`;
  }
  if (answer?.kind !== 'replies' || ask.kind !== 'question') return `${by} was first.`;
  const said = ask.questions.flatMap(({ id, options }) => {
    const reply = answer.replies[id];
    return reply ? [...options.filter((option) => reply.options.includes(option.id)).map(({ label }) => label), reply.text ?? []].flat() : [];
  }).join(', ');
  return said ? `${by} was first: ${said}` : `${by} was first.`;
}

/** An answer on its way that may only stand in memory. */
interface Secret {
  answer: Answer;
  by: string;
  /** Resolves once the agent has it. */
  given: Promise<void>;
}

/**
 * The questions of agents and what people answer. The first answer counts and is written down before the agent hears it. One that holds a
 * secret is written down nowhere: it goes straight to the runner by `deliver`, and until the agent has it the question stays open.
 */
export function questionsOn(voice: Voice & { deliver(chatId: string, key: string, command: RunnerCommand): Promise<void>; /** What an agent hears in the place of an answer that only we keep. */ asOnce(ask: Ask, answer: Answer): Answer }) {
  const { store, now, deliver, asOnce } = voice;
  const { asks } = store;
  const say = sayOn(voice);
  const secrets = new Map<string, Secret>();
  /** How often an agent did not take a secret. */
  const failures = new Map<string, number>();
  const nameOf = (chatId: string, askId: string) => JSON.stringify([chatId, askId]);

  async function giveSecret(chatId: string, { askId, askedAt }: AskRow, answer: Answer, by: string): Promise<void> {
    const name = nameOf(chatId, askId);
    const first = secrets.get(name);
    if (first) {
      if (first.by === by && isDeepStrictEqual(first.answer, answer)) return first.given;
      refuse('already-answered', `${first.by} was first.`);
    }
    // Known again after a restart by who gave it, never by what it is: the runner then says once more how it went the first time.
    const key = `secret:${JSON.stringify([askId, askedAt, by, failures.get(name) ?? 0])}`;
    const given = deliver(chatId, key, { type: 'answer', askId, answer }).then(
      () => writeDown(chatId, askId, secrets.get(name)!),
      ({ code, message }: Trouble & Error) => {
        if (code === 'let-go') refuse('closing', 'CinderTrack is closing. The question is still open when it is back.');
        if (code === 'already-answered') refuse('already-answered', 'You have answered this already, with something else. The first answer counts.');
        if (code === 'ask-gone' && asks.get(chatId, askId)?.state === 'answered') refuse('already-answered', 'Somebody else was first.');
        if (['gone', 'unknown', 'ask-gone'].includes(code)) refuse('ask-gone', 'The agent does not wait for this answer any more.');
        failures.set(name, (failures.get(name) ?? 0) + 1);
        refuse('wrong-answer', message);
      },
    ).finally(() => secrets.delete(name));
    secrets.set(name, { answer, by, given });
    return given;
  }

  /** The agent has it, so it is not to be delivered again: what stands there would tell it nothing. */
  function writeDown(chatId: string, askId: string, { answer, by }: Secret): void {
    store.inOne(() => {
      const known = asks.get(chatId, askId);
      if (known) asks.answer(chatId, askId, withoutSecrets(known.ask, answer), by, now());
      asks.settle(chatId, askId);
    });
  }

  const toTell = (chatId: string): Telling[] =>
    asks.toDeliver(chatId).map(({ askId, ask, answer, answeredAt }) => ({
      id: askId, key: `answer:${askId}:${answeredAt}`, tries: 0, command: { type: 'answer', askId, answer: asOnce(ask, answer!) },
    }));

  return {
    toTell,
    async answer(chatId: string, askId: string, answer: Answer, by: string): Promise<void> {
      const known = asks.get(chatId, askId);
      if (known?.state === 'open' && !fits(known.ask, answer)) refuse('wrong-answer', 'This is no answer to that question.');
      const kept = known ? withoutSecrets(known.ask, answer) : answer;
      // One answered by nobody we know may be theirs: the core ended before it could write that down. The runner knows.
      const mayBeNew = known?.state === 'open' || (known?.state === 'answered' && known.by === null);
      if (known && mayBeNew && (kept !== answer || secrets.has(nameOf(chatId, askId)))) return giveSecret(chatId, known, answer, by);
      const { first, ask } = asks.answer(chatId, askId, kept, by, now());
      if (first) return;
      if (ask?.state !== 'answered') refuse('ask-gone', 'The agent does not wait for this answer any more.');
      // The same press, sent again after the line broke.
      if (ask.by === by && isDeepStrictEqual(ask.answer, kept)) return;
      const said = whoWasFirst(ask);
      const note = ask.answer && 'note' in ask.answer ? ask.answer.note : undefined;
      refuse('already-answered', note ? `${said} With these words: ${note}` : said);
    },
    /** Before an event of the agent comes into the rows: only here is it known who gave the secret it speaks of. */
    beforeFolding(chatId: string, event: AgentEvent): void {
      if (event.type !== 'ask-over') return;
      failures.delete(nameOf(chatId, event.askId));
      const secret = event.answer && secrets.get(nameOf(chatId, event.askId));
      if (secret) writeDown(chatId, event.askId, secret);
    },
    carried(chatId: string, key: string, error: Trouble | null): void {
      const told = toTell(chatId).find((one) => one.key === key);
      // Without an error the agent says itself that the question is over.
      if (!told || !error) return;
      if (error.code === 'ask-gone') return asks.settle(chatId, told.id);
      if (error.code === 'gone' || error.code === 'unknown') return;
      store.inOne(() => {
        asks.reopen(chatId, told.id);
        say(chatId, 'warning', (say) => say('chat.noAnswer'));
      });
    },
  };
}
