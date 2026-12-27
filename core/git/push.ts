import { accountEnv } from './account.ts';
import { commitOf } from './look.ts';
import { guardOf, unagreedAt } from './programs.ts';
import { git, inTurn, line, run, RunError, wordsOf, type Write } from './run.ts';
import { Stop } from './stuck.ts';

/** A branch on a server, by the name the server has in this repository. */
export type Server = { remote: string; branch: string };

const setting = async (folder: string, name: string): Promise<string> => line(await git(folder, ['config', '--get', name], { ok: [0, 1] }));

/** Where a branch of this repository is on a server; null when there is no server. */
export async function serverOf(folder: string, branch: string): Promise<Server | null> {
  const remotes = String((await git(folder, ['remote'])).out).split('\n').filter(Boolean);
  const followed = await setting(folder, `branch.${branch}.remote`);
  if (remotes.includes(followed)) return { remote: followed, branch: (await setting(folder, `branch.${branch}.merge`)).replace(/^refs\/heads\//, '') || branch };
  if (remotes.length === 0) return null;
  const remote = remotes.includes('origin') ? 'origin' : remotes[0]!;
  // Work is not sent to a server by guessing.
  if (remote !== 'origin' && remotes.length > 1) throw new Stop({ kind: 'gone', what: 'remote', name: remotes.join(', ') });
  return { remote, branch };
}

export const trackingRef = ({ remote, branch }: Server): string => `refs/remotes/${remote}/${branch}`;

/** Asks the server where the branch is now. Null: it is new there. `local` is the branch here that follows it. */
export function fetchTip(folder: string, server: Server, local: string): Promise<string | null> {
  return inTurn(folder, async (write) => {
    const [ref, tracking] = [`refs/heads/${server.branch}`, trackingRef(server)];
    const isKnown = (await commitOf(folder, tracking)) || (await setting(folder, `branch.${local}.merge`));
    try {
      await write(folder, ['fetch', '-q', '--no-tags', '--no-prune', '--no-write-fetch-head', '--no-recurse-submodules', '--end-of-options', server.remote, `+${ref}:${tracking}`], { time: 10 * 60_000 });
    } catch (error) {
      const there = await git(folder, ['ls-remote', '--exit-code', '--end-of-options', server.remote, ref], { ok: [0, 2, 128] });
      if (there.code !== 2) throw error;
      // It was there: to make it again would bring back a branch somebody deleted or renamed.
      if (isKnown) throw new Stop({ kind: 'gone', what: 'into', name: `${server.remote}/${server.branch}` });
      return null;
    }
    return commitOf(folder, tracking);
  });
}

/**
 * `behind`: Git itself saw that the server has commits we lack. `moved`: the server's branch is not any more at the commit to push over.
 * `rules`: the server said no.
 */
export type Sent = { taken: boolean; said: string; why?: 'behind' | 'moved' | 'rules' };

/** Sends one commit to a branch of the server, never by force. */
export const push = (folder: string, commit: string, server: Server): Promise<Sent> => inTurn(folder, (write) => send(write, folder, commit, server));

/** The same in the turn of the repository. `over`: the commit on the server that this one takes the place of. */
export async function send(write: Write, folder: string, commit: string, server: Server, over?: string): Promise<Sent> {
  const ref = `refs/heads/${server.branch}`;
  const addresses = String((await git(folder, ['remote', 'get-url', '--push', '--all', '--end-of-options', server.remote])).out).split('\n').filter(Boolean);
  const open = [...new Set((await unagreedAt(folder, addresses)).map(({ name }) => name))].join(', ');
  if (open) throw new Stop({ kind: 'git', said: `A push starts programs in "${server.remote}", a repository on this computer: ${open}. Agree to what this folder brings along first, then push again.` });
  const lease = over ? [`--force-with-lease=${ref}:${over}`] : [];
  const { code, out, said } = await write(folder, ['push', '--porcelain', '--no-follow-tags', '--recurse-submodules=check', ...lease, '--end-of-options', server.remote, `${commit}:${ref}`], { ok: [0, 1] });
  if (code === 0) return { taken: true, said };
  // Git answers for each branch it offered, after all that a hook printed. Without an answer it did not get that far: the person's hook forbade it.
  const answer = String(out).split('\n').findLast((one) => one.startsWith('!\t') && one.includes(`\t${commit}:${ref}\t`));
  if (answer) return { taken: false, said, why: !answer.includes('\t[rejected]') ? 'rules' : answer.includes('(stale info)') ? 'moved' : 'behind' };
  // Of the two streams only the end of the second is Git's.
  const last = /(?:^|\n)(error: failed to push some refs to [^\n]*)$/.exec(said)?.[1] ?? '';
  // Without words on the second stream `said` is already the first.
  const printed = wordsOf(out);
  const hook = [printed, said === printed ? '' : said.slice(0, said.length - last.length).trim()].filter(Boolean).join('\n');
  throw new Stop({ kind: 'hook', hook: 'push', said: hook, ...(last && { git: last }) });
}

/** `gh` never asks anything: nobody sits at its terminal. It starts Git by itself, which runs nothing that the repository names. */
export const ghEnv = async (folder: string) =>
  ({ ...process.env, ...(await accountEnv(folder)), GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1', ...(await guardOf(folder, 'look')) }) as Record<string, string>;

/** Opens a request with `gh` and returns its address; null when `gh` is not there, not signed in or does not know the server. */
export async function openRequest(folder: string, request: { from: string; into: string; title: string; body: string; draft?: boolean }): Promise<string | null> {
  const args = ['pr', 'create', '--head', request.from, '--base', request.into, '--title', request.title, '--body-file', '-', ...(request.draft ? ['--draft'] : [])];
  let words: string;
  try {
    words = String((await run('gh', args, folder, { input: request.body, env: await ghEnv(folder) })).out);
  } catch (error) {
    if (!(error instanceof RunError)) throw error;
    // One that is there already is told as a failure, with its address.
    words = error.said;
  }
  return words.match(/https:\/\/\S+\/pull\/\d+/)?.[0] ?? null;
}

/** Where a person opens the request by hand: GitHub's page, or the address the server gave with the push. */
export function requestAddress(remote: string, into: string, from: string, said: string): string | null {
  const project = remote.match(/^(?:https:\/\/(?:[^/@]*@)?|ssh:\/\/git@|git@)github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?\/?$/)?.[1];
  const plain = (branch: string) => branch.split('/').map(encodeURIComponent).join('/');
  if (project) return `https://github.com/${project}/compare/${plain(into)}...${plain(from)}?expand=1`;
  return said.match(/^remote:.*?(https?:\/\/\S+)/m)?.[1] ?? null;
}

export const addressOf = async (folder: string, remote: string): Promise<string> => line(await git(folder, ['remote', 'get-url', '--push', '--end-of-options', remote]));
