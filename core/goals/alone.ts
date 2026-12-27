import type { Alone, Goal, Proof, ProofKind } from '../../protocol/goals.ts';

/** What a rule is held against. */
export interface Judged {
  /** What the level still asks for. */
  missing: ProofKind[];
  /** Those of the round, the oldest first. */
  proofs: Pick<Proof, 'kind' | 'ok' | 'old'>[];
  /** Test commands that were red the last time they ran. */
  red: string[];
  files: Goal['files'];
  /** Those of them whose mode changed, or that are no plain file. */
  turned: string[];
  apart: Goal['apart'];
  /** So many questions were settled without the person. */
  decided: number;
  ignored: Goal['ignored'];
  isBlind: boolean;
  byKey: boolean;
}

/** The first thing that is not so. */
export type No = 'key' | 'blind' | 'nothing' | 'missing' | 'tests' | 'unchecked' | 'red' | 'read' | 'decided' | 'apart' | 'ignored' | 'kind' | 'never' | 'files' | 'lines';

/** Whether a goal lands without a press. What nobody can tell is a no. */
export function mayLandAlone(rule: Alone, goal: Judged): true | No {
  const last = (kind: ProofKind) => goal.proofs.findLast((proof) => proof.kind === kind);
  const holds = (kind: ProofKind) => last(kind)?.ok === true && last(kind)?.old === false;
  if (goal.byKey) return 'key';
  if (goal.isBlind) return 'blind';
  if (goal.files.length === 0) return 'nothing';
  if (goal.missing.length > 0) return 'missing';
  if (!holds('tests')) return 'tests';
  if (last('missing')) return 'unchecked';
  if (goal.red.length > 0) return 'red';
  if (last('read') || rule.read ? !holds('read') : false) return 'read';
  if (goal.decided > 0) return 'decided';
  if (goal.apart.length > 0) return 'apart';
  if (goal.ignored && goal.ignored.files.length + goal.ignored.more > 0) return 'ignored';
  // Nothing to count: an image, a mode, a file without a line.
  if (goal.turned.length > 0 || goal.files.some(({ added, removed }) => added + removed === 0)) return 'kind';
  if (goal.files.some(({ path }) => touches(rule.never, path))) return 'never';
  if (goal.files.length > rule.files) return 'files';
  if (goal.files.reduce((sum, { added, removed }) => sum + added + removed, 0) > rule.lines) return 'lines';
  return true;
}

export const wouldHave = (rule: Alone, landed: Judged[]): { yes: number; of: number } => ({ yes: landed.filter((goal) => mayLandAlone(rule, goal) === true).length, of: landed.length });

const plain = (text: string) => text.normalize('NFC').toLowerCase();

/**
 * Whether one of these patterns names the file. A name without a folder counts anywhere, what names a folder counts for all in it; `*` stays within
 * a folder, `**` does not. Large and small letters are the same: on a Mac they lead to one file.
 */
export const touches = (patterns: string[], file: string): boolean => patterns.some((pattern) => asRule(pattern)?.test(plain(file)) ?? false);

function asRule(pattern: string): RegExp | null {
  const whole = plain(pattern.trim()).replace(/^\.\//, '');
  const parts = whole.split('/').filter(Boolean);
  if (parts.length === 0) return null;
  // `**` once is as good as twice, and quicker.
  const steps = (whole.includes('/') && !/^[^/]+\/$/.test(whole) ? parts : ['**', ...parts]).filter((part, at, all) => part !== '**' || all[at - 1] !== '**');
  const isAll = steps.at(-1) === '**';
  const words = (isAll ? steps.slice(0, -1) : steps).map((part) => (part === '**' ? '(?:[^/]+/)*' : `${part.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '[^/]*')}/`)).join('');
  // Behind a pattern that ends in `**` something has to come; else the file itself is meant too.
  return new RegExp(isAll ? `^${words}[^]+$` : `^${words.replace(/\/$/, '')}(?:/[^]*)?$`);
}
