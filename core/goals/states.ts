import type { GoalState } from '../../protocol/goals.ts';

/** Something that may not be done. The text is for whoever tried: an agent reads it as the answer of its tool. */
export class Refused extends Error {
  code: string;
  text: string;
  constructor(code: string, text: string) {
    super(text);
    this.code = code;
    this.text = text;
  }
}

/** Every way a goal can go. An agent's calls and a person's presses ask for one; only the core takes it. */
const arrows: Record<GoalState, readonly GoalState[]> = {
  working: ['needs-you', 'ready', 'dropped'],
  'needs-you': ['working'],
  ready: ['landing', 'working'],
  landing: ['done', 'needs-you'],
  // With its code still on its own branch alone, it can be brought home.
  done: ['landing'],
  dropped: [],
};

export function move(from: GoalState, to: GoalState): GoalState {
  if (!arrows[from].includes(to)) throw new Refused('goal-state', 'The goal has moved on meanwhile, so this cannot be done any more.');
  return to;
}
