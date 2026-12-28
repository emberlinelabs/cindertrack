import type { Attachment } from '../../protocol/events.ts';
import type { Goal } from '../../protocol/goals.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import type { Store } from '../store/open.ts';
import type { Files } from './files.ts';

const mostTurns = 40;
const longestWords = 2000;
const longestAll = 40_000;

const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most).trimEnd()} […]` : text);
const quoted = (text: string) => cut(text.trim(), longestWords).replace(/^/gm, '> ');
const fact = (name: string, value: string | null | undefined) => (value ? [`- ${name}: ${value}`] : []);

/**
 * Another chat for an agent that is told of it: who it is, its last words, and what was asked and answered, newest first. Never what was
 * done in between: that would be the whole course, and the files say it better.
 */
export function outlineOf(store: Store, { id, title, adapter, folder, branch, state, changedAt }: ChatLine): string {
  const turns: { asked: string[]; answer: string }[] = [];
  for (const { kind, body, parent } of store.olderRows(id, Number.MAX_SAFE_INTEGER, 100_000).items) {
    if (kind !== 'words' || parent !== null || !body.text.trim()) continue;
    if (body.who === 'person') {
      if (body.from !== 'app') turns.at(-1)?.answer === '' ? turns.at(-1)!.asked.push(body.text) : turns.push({ asked: [body.text], answer: '' });
    } else if (turns.length > 0) turns.at(-1)!.answer = body.text;
  }
  const newest = turns.reverse().slice(0, mostTurns);
  const last = newest.find(({ answer }) => answer)?.answer;
  const parts = [
    `# Chat “${title}”`,
    [...fact('Agent', adapter), ...fact('Folder', folder), ...fact('Branch', branch), ...fact('State', state), ...fact('Last changed', new Date(changedAt).toISOString())].join('\n'),
    ...(last ? [`## Last words\n\n${cut(last.trim(), 2 * longestWords)}`] : []),
    `## What was asked and answered, newest first${turns.length > newest.length ? ` (${newest.length} of ${turns.length})` : ''}`,
    ...newest.map(({ asked, answer }) => [...asked.map(quoted), ...(answer ? [cut(answer.trim(), longestWords)] : [])].join('\n\n')),
  ];
  return `${cut(parts.join('\n\n'), longestAll)}\n`;
}

/** A goal for such an agent: what was wanted, how it stands, what is proven and what not, and which files it changed. */
export function outlineOfGoal({ title, wish, state, round, question, proofs, missing, files, branch }: Goal): string {
  const now = proofs.filter((proof) => proof.round === round && !proof.old);
  const parts = [
    `# Goal “${title}”`,
    [...fact('State', state), ...fact('Round', String(round)), ...fact('Branch', branch)].join('\n'),
    `## What was wanted\n\n${cut(wish.trim(), 2 * longestWords)}`,
    ...(question ? [`## It waits for an answer\n\n${cut(question.text, longestWords)}`] : []),
    ...(now.length > 0 ? [`## Proof\n\n${now.map(({ kind, ok, text, value }) => `- ${kind}, ${ok ? 'passed' : 'not passed'}: ${cut([text, value].filter(Boolean).join(', '), 300)}`).join('\n')}`] : []),
    ...(missing.length > 0 ? [`Still asked for: ${missing.join(', ')}`] : []),
    ...(files.length > 0 ? [`## Changed files\n\n${files.slice(0, 200).map(({ path, added, removed }) => `- ${path} (+${added} −${removed})`).join('\n')}`] : []),
  ];
  return `${cut(parts.join('\n\n'), longestAll)}\n`;
}

/** Goes with a message as a file: the agent reads it when it needs it, and the person sees that it goes. `isCopy`: the same words are the same file. */
export const keepOutline = (files: Pick<Files, 'keep'>, forChat: string, title: string, text: string, isCopy = false): Attachment =>
  files.keep(forChat, { name: `${title.replace(/[\\/:*?"<>|\p{C}\s]+/gu, ' ').trim().slice(0, 60) || 'chat'}.md`, mime: 'text/markdown' }, Buffer.from(text), isCopy);
