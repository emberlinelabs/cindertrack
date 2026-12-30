import type { Check, Condition, Land, Step, Workflow } from './workflows.ts';

/** Which way a goal takes through a workflow, for the core that holds an agent to it and for the page on which one is laid. */

export interface Changed { path: string; added: number; removed: number }

/** Written by a program, thousands of lines at once, and nobody reads them. */
const locks = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|deno\.lock|Cargo\.lock|go\.sum|poetry\.lock|uv\.lock|pdm\.lock|Pipfile\.lock|Gemfile\.lock|composer\.lock|Podfile\.lock|Package\.resolved|pubspec\.lock|mix\.lock|flake\.lock|packages\.lock\.json|gradle\.lockfile)$/;
/** What builds and ships. */
const pipelines = /(?:^|\/)(?:\.github\/(?:workflows|actions)\/|\.circleci\/|\.buildkite\/|\.gitlab-ci\.yml$|\.travis\.yml$|Jenkinsfile$|(?:azure|bitbucket)-pipelines\.yml$)/;
const risky = /\b(?:auth|oauth|authentication|authorization|login|signin|sign in|sso|passwords?|credentials?|migrations?|migrate)\b/;
/** `src/useAuth.ts` as "src use auth ts": a name is told by its words, so that an author is no sign-in. */
const wordsOf = (path: string) => path.replace(/([a-z])([A-Z])|([A-Z])([A-Z][a-z])/g, '$1$3 $2$4').replace(/[^A-Za-z]+/g, ' ').toLowerCase();
/** Where a few lines can lock everybody out, lose data or ship something else. shortcut: judged by names alone; to be a list of the project once somebody misses a file. */
const isRisky = (path: string) => pipelines.test(path) || risky.test(wordsOf(path));

export function isLarge(files: Changed[], from: { lines: number; files: number }): boolean {
  const counted = files.filter(({ path }) => !locks.test(path));
  return counted.length > from.files || counted.reduce((sum, { added, removed }) => sum + added + removed, 0) > from.lines;
}
export const touchesRisky = (files: Changed[]): boolean => files.some(({ path }) => !locks.test(path) && isRisky(path));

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

/** What is known of a goal, to find its way. */
export interface Facts {
  /** Null: nobody can tell which. */
  files: Changed[] | null;
  hasFailed: boolean;
  /** What the commands of conditions said, by the id of their case. */
  said: Record<string, boolean>;
  /** A person set the goal, so it has to pass the tests whatever the workflow says. */
  needsTests: boolean;
}

export interface Taken {
  checks: Check[];
  /** The ids of the cases it went into. */
  cases: string[];
  /** Null while `decides` has not said. */
  lands: Land | null;
  /** The command that has to say which way it goes from here. */
  decides: { id: string; command: string } | null;
}

/** Undefined: its command has not said. */
function isSo(when: Condition, caseId: string, { files, hasFailed, said }: Facts): boolean | undefined {
  switch (when.kind) {
    case 'large': return !files || isLarge(files, when);
    case 'risky': return !files || touchesRisky(files);
    case 'large-or-risky': return !files || isLarge(files, when) || touchesRisky(files);
    case 'files': return !files || files.some(({ path }) => touches(when.files, path));
    case 'failed': return hasFailed;
    case 'command': return said[caseId];
  }
}

/** The way of a goal, as far as it can be told. */
export function wayThrough({ steps }: Pick<Workflow, 'steps'>, facts: Facts): Taken {
  const taken: Taken = { checks: [], cases: [], lands: null, decides: null };
  /** True: it goes on behind these steps. */
  function go(some: Step[]): boolean {
    for (const step of some) {
      if (step.kind === 'land') return (taken.lands = step), false;
      if (step.kind !== 'branch') {
        taken.checks.push(step);
        continue;
      }
      for (const one of step.cases) {
        const answer = one.when === null || isSo(one.when, one.id, facts);
        if (answer === undefined) return (taken.decides = { id: one.id, command: (one.when as Extract<Condition, { kind: 'command' }>).command }), false;
        if (!answer) continue;
        taken.cases.push(one.id);
        if (!go(one.steps)) return false;
        break;
      }
    }
    return true;
  }
  go(steps);
  // Nothing merges without a press and without tests.
  if ((facts.needsTests || taken.lands?.how === 'alone') && !taken.checks.some(({ kind }) => kind === 'run')) taken.checks.unshift({ kind: 'run', id: 'own-tests', command: null, fails: 'back', times: 3 });
  return taken;
}
