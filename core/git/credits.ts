import { ready } from './look.ts';
import { inTurn, line, list, git } from './run.ts';

/** The setting: whether agents may name themselves in commits and pull requests. Off for a new person. */
export const creditLines = 'credit-lines';
export const mayCredit = (rows: { get(scope: string, name: string): unknown }, projectId: string): boolean =>
  (rows.get(projectId, creditLines) ?? rows.get('all', creditLines)) === true;

const agent = String.raw`(?:Claude(?: Code)?|(?:OpenAI )?Codex|(?:GitHub )?Copilot|Cursor(?: Agent)?|Gemini(?: CLI)?|OpenCode|Pi|Amp|Aider|Devin|Droid|Goose|Grok|Kimi(?: Code)?|Qwen(?: Code)?|Antigravity)`;
/** Behind the name of an agent may stand its model, such as "Opus 5.6 (1M context)", but no family name of a person. */
const named = String.raw`${agent}(?: (?:Opus|Sonnet|Haiku|Fable|GPT)?[-\w.]*\d[\w.]*)*(?: \([^)]*\))?`;
const address = String.raw`(?:no-?reply@(?:anthropic|openai|cursor|google|opencode|ampcode|aider)\.\w+|cursoragent@cursor\.com|amp@ampcode\.com|codex@openai\.com|\d+\+(?:Copilot|devin-ai-integration\[bot\]|claude\[bot\])@users\.noreply\.github\.com)`;
const credits = [
  new RegExp(String.raw`^(?:co-authored|assisted|generated)-by:\s*(?:[^<>]*<${address}>|${named}(?:\s*<(?:no-?reply@[^>]*)?>)?)\s*$`, 'i'),
  new RegExp(String.raw`^[^\p{L}\p{N}\[]*(?:generated|created|made|written|assisted) (?:(?:with|by|using) \[${named}\]\(https?:[^)\s]*\)|(?:with|using) ${named})\.?\s*$`, 'iu'),
  /^Claude-Session:\s*https:\/\/claude\.ai\/\S+\s*$/i,
];

/** The message without the lines by which an agent names itself. One that is nothing else stays: a commit needs a message. */
export function withoutCredits(message: string): string {
  const lines = message.split('\n');
  const kept: string[] = [];
  let wasCut = false;
  for (const one of lines) {
    if (credits.some((credit) => credit.test(one))) wasCut = true;
    // The empty lines around what is cut are not left standing one above the other.
    else if (!wasCut || one.trim() !== '' || (kept.at(-1) ?? '').trim() !== '') kept.push(one);
  }
  if (kept.length === lines.length) return message;
  return kept.join('\n').trimEnd() || message;
}

/**
 * Takes those lines out of the messages of this branch's own commits: not of any that a server or another branch has. The content, the people
 * and the times stay, and nothing in the folder is touched.
 */
export function cleanBranch(folder: string, branch: string): Promise<void> {
  return inTurn(folder, async (write) => {
    const { head } = await ready(folder, branch);
    const own = ['--not', '--remotes', '--tags', `--exclude=${branch}`, '--branches'];
    const commits = list(await git(folder, ['log', '-z', '--reverse', '--topo-order', '--format=%H%n%P%n%an%n%ae%n%aI%n%cn%n%ce%n%cI%n%B', 'HEAD', ...own, '--']));
    const next = new Map<string, string>();
    for (const one of commits) {
      const [id, parents, an, ae, at, cn, ce, ct, ...rest] = one.split('\n') as [string, string, string, string, string, string, string, string, ...string[]];
      const message = rest.join('\n');
      const clean = withoutCredits(message);
      const before = parents.split(' ').filter(Boolean);
      if (clean === message && !before.some((parent) => next.has(parent))) continue;
      const isSigned = /^gpgsig/m.test(String((await git(folder, ['cat-file', 'commit', id])).out).split('\n\n')[0]!);
      const env = { GIT_AUTHOR_NAME: an, GIT_AUTHOR_EMAIL: ae, GIT_AUTHOR_DATE: at, GIT_COMMITTER_NAME: cn, GIT_COMMITTER_EMAIL: ce, GIT_COMMITTER_DATE: ct };
      const words = ['-c', 'i18n.commitEncoding=UTF-8', 'commit-tree', `${id}^{tree}`, ...before.flatMap((parent) => ['-p', next.get(parent) ?? parent]), ...(isSigned ? ['-S'] : []), '-F', '-'];
      next.set(id, line(await write(folder, words, { env, input: clean.endsWith('\n') ? clean : `${clean}\n` })));
    }
    const last = head && next.get(head);
    // All at once, and only if nobody has committed meanwhile.
    if (last) await write(folder, ['update-ref', '-m', 'cindertrack: without credit lines', `refs/heads/${branch}`, last, head]);
  });
}
