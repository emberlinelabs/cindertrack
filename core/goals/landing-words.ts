import type { Landed, Stuck } from '../../protocol/landing.ts';
import type { Say } from '../words/words.ts';
import type { sentence } from './land.ts';

const most = 10;
/** The first names, and how many more there are. */
export const someOf = (say: Say, files: string[], atMost = most): string[] => (files.length > atMost ? [...files.slice(0, atMost), say('more', { count: files.length - atMost })] : files);
/** The end of what a program printed: there it says what is wrong. */
const quote = (said: string) => (said.trim() ? `\n\n${said.trim().slice(-1500)}` : '');

/** What a landing says to a person: what it will do, what came of it, and why it cannot go on. */
export const landingWords = (say: Say) => {
  const files = (all: string[]) => someOf(say, all);
  const weighed = (all: { path: string; bytes: number | null }[]) =>
    all.map(({ path, bytes }) => (bytes === null ? path : say('landing.weighed', { path, size: bytes < 1e7 ? bytes / 1e6 : Math.round(bytes / 1e6) })));
  /** One sentence after the other; Japanese and Chinese have no space between them. */
  const together = (...all: (string | false | null | undefined | 0)[]) => (all.filter(Boolean) as string[]).reduce((first, next) => (first ? say('together', { first, next }) : next), '');
  /** What Git has not finished. */
  const half = (busy: string) => say(`landing.half.${busy as 'merge'}`);
  const its = {
    half,
    /** `isAfter`: only what comes once all is committed. '': nothing does. */
    willDo({ key, values: { branch, into, server, after, others } }: ReturnType<typeof sentence>, isAfter = false): string {
      const how = key.split('.')[1]!;
      const values = { branch: branch ?? '', into: into ?? '', server: server ?? '' };
      const inPlace = branch === into;
      const does = how === 'pull-request' ? say('landing.pullRequest', values)
        : how === 'merge-push' ? say(!inPlace ? 'landing.mergePush' : isAfter ? 'landing.pushes' : 'landing.commitPush', values)
        : how === 'merge' && !inPlace ? say('landing.merge', values)
        : !isAfter && say('landing.commit', values);
      return together(does, after && say('landing.thenRuns', { command: after }), others && say('landing.others', { count: Number(others) }));
    },
    /** Over the button of a goal of which nothing differs. `stayed`: what does differ in the folder, and not by the goal. */
    endsOnly: (stayed: string[]): string => together(say('landing.endsOnly'), stayed.length > 0 && say('landing.stayed', { files: files(stayed) })),
    /** Over the button of a goal that is done, whose code `into` still lacks. */
    notYet: (branch: string, into: string, does: string): string => together(say('landing.notYet', { branch, into }), does),
    landed({ how, commits, branch, into, server, here, request, leftOut, notTaken = [] }: Landed): string {
      const stays = notTaken.length > 0 && say('landing.notTaken', { files: files(notTaken) });
      if (commits === 0) return together(say('landing.nothing'), stays);
      if (how === 'pull-request') return say(request?.opened ? 'landing.requestOpen' : 'landing.requestToOpen', { address: request?.address ?? server ?? '' });
      const values = { branch: branch ?? '', into: into ?? '', server: server ?? '' };
      const where = say(how === 'commit' ? 'landing.committed' : server ? 'landing.landedPushed' : 'landing.landed', values);
      // Without it a person looks for the new code in a folder that does not have it.
      const left = here?.state === 'left' && here.folder !== null && say(here.files.length > 0 ? 'landing.hereLeft' : 'landing.hereAsItWas', { folder: here.folder, files: files(here.files) });
      return together(where, left, leftOut.length > 0 && say('landing.leftOut', { files: files(leftOut) }), stays);
    },
    after: (after: NonNullable<Landed['after']>, command: string): string =>
      say(`landing.after.${after.state}`, { command }) + (after.state === 'failed' && 'said' in after ? quote(after.said) : ''),
    /** What became of the files in the worktree that Git ignores. */
    went: ({ again = [], brought = [] }: Extract<NonNullable<Landed['worktree']>, { state: 'gone' }>): string =>
      together(brought.length > 0 && say('landing.brought', { files: files(brought) }), again.length > 0 && say('landing.madeAgain', { files: files(weighed(again)) })),
    kept: (folder: string, why: string[]): string => say('landing.kept', { folder, why: files(why) }),
    /** To a press that came too late, or with too little. */
    notAsSeen: say('landing.notAsSeen'),
    notThat: (all: string[]): string => say('landing.notThat', { files: files(all) }),
    goesAlong: (all: string[]): string => say('landing.goesAlong', { files: files(all) }),
    stuck(why: Stuck, into: string): string {
      switch (why.kind) {
        case 'conflict':
          return say('landing.conflict', { branch: why.with ?? into, files: files(why.files) });
        case 'tests':
          return say('landing.tests', { into }) + quote(why.said);
        case 'rule':
          return say(`landing.rule.${why.how}`, { rule: why.rule, command: why.command });
        case 'key':
          return say('landing.keyTaken', { key: why.key });
        case 'unproven':
          return why.files[0] ? say('landing.unproven', { files: files(why.files) }) : say('landing.unprovenSomewhere');
        case 'refused':
          return say('landing.refused') + quote(why.said);
        case 'dirty':
          return say(`landing.dirty.${why.why}`, { files: files(why.files), half: half(why.files[0] ?? 'merge'), folder: why.folder });
        case 'gone':
          return why.what === 'into' && !why.name ? say('landing.gone.intoWhich') : say(`landing.gone.${why.what}`, { name: why.name });
        case 'working':
          return say('landing.working', { chat: why.chat });
        case 'hook':
          return say('landing.hook', { hook: why.hook }) + quote(why.said);
        case 'committer':
          return say(`landing.committer.${why.why}`, { agent: why.agent, files: files(why.files) });
        case 'git':
          return say('landing.git') + quote(why.said);
      }
    },
    /** Why it was not taken back, or cannot be worked on again. */
    clash(why: Stuck, into: string): string {
      if (why.kind === 'conflict') return say('landing.laterSame', { files: files(why.files) });
      return why.kind === 'working' ? say('landing.backWorking', { chat: why.chat }) : its.stuck(why, into);
    },
    notBack: (why: Stuck, into: string): string => together(say('landing.notBack'), its.clash(why, into)),
  };
  return its;
};
