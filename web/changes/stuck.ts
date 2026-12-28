import type { Stuck, Trouble } from '../../protocol/git.ts';
import { Declined } from '../panels/ask-core.ts';
import { t } from '../words/words.ts';

/** What did not work: a sentence, what Git or a hook said, and whether an agent could mend it. */
export interface Stop {
  text: string;
  said: string;
  forAgent: boolean;
  why: Stuck['kind'] | Trouble['why'] | 'other';
  /** Files of the person that are in the way, not committed. */
  files?: string[];
  /** The ways on that whoever tried it knows. */
  ways?: { label: string; onPress: () => void }[];
}

const some = (files: string[]): string => `${files.slice(0, 5).join(', ')}${files.length > 5 ? '…' : ''}`;

/** What Git has not finished, as a whole sentence for each: no language can put the bare word into one. */
export const halfDone = (busy: string): string => t(`change.half.${busy as 'merge'}`);

export function stopOf(error: unknown): Stop {
  const stuck = error instanceof Declined ? (error.more.stuck as Stuck | undefined) : undefined;
  if (!stuck) return { text: (error as Error).message, said: '', forAgent: false, why: 'other' };
  const said = 'said' in stuck ? stuck.said : '';
  const text = {
    conflict: () => t('change.stuck.conflict', { files: some('files' in stuck ? stuck.files! : []) }),
    tests: () => t('change.stuck.tests'),
    unproven: () => t('change.stuck.unproven'),
    refused: () => t('change.trouble.unknown'),
    // Only goals have tests an agent named, are begun with a key, and are committed by their agent.
    committer: () => t('change.trouble.unknown'),
    rule: () => t('change.trouble.unknown'),
    key: () => t('change.trouble.unknown'),
    dirty: () => (stuck.kind === 'dirty' ? t(`change.stuck.${stuck.why}`, { files: some(stuck.files), half: halfDone(stuck.files[0] ?? 'merge') }) : ''),
    gone: () => (stuck.kind === 'gone' ? t('change.stuck.gone', { name: stuck.name.split('/').at(-1)! }) : ''),
    working: () => (stuck.kind === 'working' ? t('change.stuck.working', { chat: stuck.chat }) : ''),
    hook: () => t('change.stuck.hook'),
    git: () => t('change.stuck.git'),
  }[stuck.kind]();
  const files = stuck.kind === 'dirty' && (stuck.why === 'open' || stuck.why === 'untracked') ? { files: stuck.files } : {};
  return { text, said, ...files, forAgent: stuck.kind === 'hook' || stuck.kind === 'conflict' || stuck.kind === 'tests' || stuck.kind === 'git', why: stuck.kind };
}

/** What a server said no to. Without a line to it or without signing in no agent can help. */
export const troubleOf = ({ why, said }: Trouble): Stop => ({ text: t(`change.trouble.${why === 'other' ? 'unknown' : why}`), said, forAgent: why === 'hook' || why === 'other', why });
