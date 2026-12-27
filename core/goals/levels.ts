import type { Goal, Level, Proof, ProofKind, Way } from '../../protocol/goals.ts';

/** What a level sets. Caps, landing and the test command are a project's own and no matter of level. */
export type Switches = Pick<Way, 'wants' | 'readFrom' | 'skills' | 'delegation' | 'goals'>;

const helpers = (how: 'off' | 'any'): Way['delegation'] => ({ how, providers: [], atOnce: null });

/** The numbers of `balanced` stand in the words of the app too: `settings.work.does.balanced`. */
export const levels: Record<Exclude<Level, 'own'>, Switches> = {
  // A goal that a program opens there has to show nothing; a person's takes its chat to `saver` (`settings.askForTests`). Whether others help stays as the person has it.
  plain: {
    wants: [],
    readFrom: { lines: 200, files: 5 },
    skills: { lean: false, 'try-it': false, 'read-again': false, land: false, explain: false },
    delegation: helpers('off'),
    goals: false,
  },
  saver: {
    wants: ['tests'],
    readFrom: { lines: 200, files: 5 },
    skills: { lean: true, 'try-it': false, 'read-again': false, land: true, explain: false },
    delegation: helpers('off'),
    goals: true,
  },
  balanced: {
    wants: ['tests', 'read'],
    readFrom: { lines: 200, files: 5 },
    skills: { lean: true, 'try-it': false, 'read-again': true, land: true, explain: false },
    delegation: helpers('any'),
    goals: true,
  },
  thorough: {
    wants: ['tests', 'read', 'tried'],
    readFrom: { lines: 0, files: 0 },
    skills: { lean: true, 'try-it': true, 'read-again': true, land: true, explain: false },
    delegation: helpers('any'),
    goals: true,
  },
};

/** Written by a program, thousands of lines at once, and nobody reads them. */
const locks = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|deno\.lock|Cargo\.lock|go\.sum|poetry\.lock|uv\.lock|pdm\.lock|Pipfile\.lock|Gemfile\.lock|composer\.lock|Podfile\.lock|Package\.resolved|pubspec\.lock|mix\.lock|flake\.lock|packages\.lock\.json|gradle\.lockfile)$/;
/** What builds and ships. */
const pipelines = /(?:^|\/)(?:\.github\/(?:workflows|actions)\/|\.circleci\/|\.buildkite\/|\.gitlab-ci\.yml$|\.travis\.yml$|Jenkinsfile$|(?:azure|bitbucket)-pipelines\.yml$)/;
const risky = /\b(?:auth|oauth|authentication|authorization|login|signin|sign in|sso|passwords?|credentials?|migrations?|migrate)\b/;
/** `src/useAuth.ts` as "src use auth ts": a name is told by its words, so that an author is no sign-in. */
const wordsOf = (path: string) => path.replace(/([a-z])([A-Z])|([A-Z])([A-Z][a-z])/g, '$1$3 $2$4').replace(/[^A-Za-z]+/g, ' ').toLowerCase();
/** Where a few lines can lock everybody out, lose data or ship something else. shortcut: judged by names alone; to be a list of the project once somebody misses a file. */
const isRisky = (path: string) => pipelines.test(path) || risky.test(wordsOf(path));

/** What has to be shown for a change of these files; null: nobody can tell which, and that counts as a large one. */
export function wants(way: Pick<Way, 'wants' | 'readFrom'>, files: Pick<Goal['files'][number], 'path' | 'added' | 'removed'>[] | null): ProofKind[] {
  const counted = files?.filter(({ path }) => !locks.test(path));
  const lines = counted?.reduce((sum, { added, removed }) => sum + added + removed, 0);
  const isRead = !counted || lines! > way.readFrom.lines || counted.length > way.readFrom.files || counted.some(({ path }) => isRisky(path));
  return way.wants.filter((kind) => kind !== 'read' || isRead);
}

/** What of it was not shown. `proofs` are those of one round, oldest first; the last of a kind counts. */
export function stillMissing(wanted: ProofKind[], proofs: Pick<Proof, 'kind' | 'ok' | 'old'>[]): ProofKind[] {
  const last = (kind: ProofKind) => proofs.findLast((proof) => proof.kind === kind);
  return wanted.filter((kind) => {
    const proof = last(kind);
    // Red tests cannot be talked away with "there are none".
    if (kind === 'tests' && !proof) return last('missing')?.old !== false;
    return !proof?.ok || proof.old;
  });
}

/** What a maker is told of that. */
export function stillWanted(missing: ProofKind[], { delegation }: Pick<Way, 'delegation'>): string {
  if (missing.length === 0) return 'When it is done, call goal_ready.';
  const byAnother = (does: string, role: string) =>
    delegation.how === 'off' ? `Another chat has to ${does} it: ask the person for one with goal_ask.` : `Have a helper ${does} it: helper_start with role "${role}".`;
  const how: Record<ProofKind, string> = {
    tests: 'Run them with goal_prove, only those of what you changed and with no pipe or `;`; if the project has none, say so with kind "missing".',
    measure: 'Measure it with goal_prove.',
    read: byAnother('read', 'reader'),
    tried: byAnother('try', 'breaker'),
    missing: 'Say with goal_prove what was not checked.',
  };
  return `Still wanted: ${missing.join(', ')}. ${missing.map((kind) => how[kind]).join(' ')}`;
}

/** Whether an agent may be set going without a word of the person: only where they let agents set others going too. "Frugal" spends nothing nobody has asked for. */
export const carriesOn = ({ delegation }: Pick<Way, 'delegation'>): boolean => delegation.how !== 'off';
