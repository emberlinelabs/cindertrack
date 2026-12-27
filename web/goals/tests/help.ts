import type { Goal, GoalLine, Proof } from '../../../protocol/goals.ts';

export const goalLine = (id: string, more: Partial<GoalLine> = {}): GoalLine => ({
  id, projectId: 'p', leadChatId: 'c', title: `Goal ${id}`, state: 'working', round: 1, question: null, known: [], adapter: 'scripted', model: null,
  doing: null, used: null, changedAt: 1, startedAt: 1, ...more,
});

export const proof = (kind: Proof['kind'], more: Partial<Proof> = {}): Proof => ({
  id: `${kind}-${Math.random()}`, round: 1, kind, text: '', ok: true, old: false, chatId: 'c', at: 1, ...more,
});

export const turn = (chatId: string, more: Partial<Goal['turns'][number]> = {}): Goal['turns'][number] => ({
  chatId, round: 1, role: 'maker', adapter: 'scripted', model: 'Opus 5.6', took: 60_000, used: 0.001, ...more,
});

export const goal = (id: string, more: Partial<Goal> = {}): Goal => ({
  ...goalLine(id), wish: 'Make it fast', proofs: [], files: [], apart: [], ignored: null, turns: [turn('c')], cap: null, branch: null,
  landing: { how: 'commit', into: null, after: null }, missing: [], lands: null, stuck: null, landed: null, takesBack: null, ...more,
});
