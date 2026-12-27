import type { Answer, Ask } from './events.ts';

/** An answer as it may be written down: of what was asked for as a secret only that it was answered. One without secrets is given back as it is. */
export function withoutSecrets(ask: Ask, answer: Answer): Answer {
  if (ask.kind !== 'question' || answer.kind !== 'replies') return answer;
  const secret = new Set(ask.questions.filter((question) => question.secret).map(({ id }) => id));
  const replies = Object.entries(answer.replies);
  if (!replies.some(([id]) => secret.has(id))) return answer;
  return { ...answer, replies: Object.fromEntries(replies.map(([id, reply]) => [id, secret.has(id) ? { options: [] } : reply])) };
}
