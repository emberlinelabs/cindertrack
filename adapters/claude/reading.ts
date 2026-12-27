import { staysIn } from '../fence.ts';
import type { Fields } from './acts.ts';
import { house } from './folder.ts';

/** Everything that begins a helper or speaks with one. */
export const helperTools = ['Agent', 'Task', 'Workflow', 'ListAgents', 'SendMessage'];

const looking = new Set([
  'Read', 'Glob', 'Grep', 'LS', 'WebFetch', 'WebSearch', 'ToolSearch', 'Skill', 'AskUserQuestion', 'ExitPlanMode', 'TodoWrite', 'TaskCreate', 'TaskUpdate',
  'TaskList', 'TaskGet', 'TaskOutput', 'TaskStop', 'ListMcpResourcesTool', 'ReadMcpResourceTool', 'Agent', 'Task', 'ListAgents', 'SendMessage',
]);

const git = /^git( --no-pager)?( -C [\w./~-]+)? (status|log|diff|show|blame|ls-files|rev-parse|describe|shortlog)\b/;
const command = /^(ls|cat|head|tail|wc|grep|rg|find|pwd|cd|echo|stat|du|which|cut|nl|basename|dirname|realpath|diff|jq)(?=\s|$)/;
// shortcut: a file that is itself called like a flag (`--pre=x`) is not seen in `rg y *`; refuse a word that begins with a glob once that matters.
const flags = /^find\b.*\s-(exec|execdir|ok|okdir|delete|fls|fprint\w*)\b|\s--(output|ext-diff|textconv|pre|hostname-bin)\b/;
/** Git also takes the beginning of a flag. And `jq` tells the environment, or reads code of its own from a file. */
const hidden = /^git\b.*\s--(ou|ext(?!ended)|textc)|^jq\b.*\b(env|ENV|import|include)\b/;
/** The programs with such flags: what the shell puts in for a `$` could be one. Of zsh are `$=x`, `$^x` and `$+x`. */
const unseen = /^(find|git|rg)\b.*\$[\w@*#?!$=^+-]/;
/** A `$` that can run something whatever the program is: `$[x]` works out what is in x, as `$path[x]` does in zsh, where `$~x` takes it for a pattern. */
const runs = /\$([({[~]|[\w@*#?!$=^+-]+\[)/;
const quoted = /\\.|'[^']*'|"(?:\\.|[^"\\])*"/g;
/** What the shell itself does something with, outside quotes. A list in braces can make a flag, and so can `$'…'`; a pattern of zsh can run something in `(…)`. */
const acts = /[<>(]|\$['"]|(^|[^&])&($|[^&])|\{(\S*,|[^}]*\.\.)/;
/** The line without the text in its quotes. */
const withoutText = (line: string) => line.replace(quoted, (one) => (one.startsWith('\\') ? '_' : one[0]!));
/** The words as the programs are given them: a flag in quotes is the same flag, a sign in quotes parts nothing, and each `$` left is one that the shell reads. */
const asGiven = (line: string) =>
  line.replace(quoted, (one) => {
    const text = one.startsWith('\\') ? one.slice(1) : one.slice(1, -1);
    return plain(one.startsWith('"') ? text.replace(/\\./g, '.') : text.replaceAll('$', '.'));
  });
const plain = (text: string) => text.replace(/[\s|;&]/g, '.');

/**
 * Whether a call leaves everything as it is. For a command this is only the first of two gates: Claude's own judgement of it comes after, and
 * this one is here because a rule of the person ("always allow npm") would open that one. `folder`: where the chat works.
 */
export function changesNothing(tool: string, input: Fields, folder: string): boolean {
  if (looking.has(tool) || tool.startsWith(`mcp__${house}__`)) return true;
  if (tool !== 'Bash' || typeof input.command !== 'string' || input.dangerouslyDisableSandbox) return false;
  // A new line ends a comment, and in a comment a quote is none: so it is refused in quotes too.
  if (/[`\n\r]/.test(input.command) || acts.test(withoutText(input.command))) return false;
  const parts = asGiven(input.command).split(/&&|\|\||[|;]/).map((part) => part.trim());
  // Git starts what the settings of a repository name, and nobody was asked about those of another one.
  if (parts.some((part) => git.test(part))) {
    const went = parts.flatMap((part) => /^cd\b\s*(.*)$/.exec(part)?.slice(1) ?? []);
    const ways = parts.flatMap((part) => /^git(?: --no-pager)? -C (\S+)/.exec(part)?.slice(1) ?? []);
    // After a second `cd` nobody can say where it stands: the first may have failed.
    if (went.length > 1 || [...went, ...ways].some((way) => /\s/.test(way) || !staysIn(plain(folder), way)) || ways.some((way) => !staysIn(plain(folder), ...went, way))) return false;
  }
  return parts.every((part) => (git.test(part) || command.test(part)) && ![flags, hidden, unseen, runs].some((bad) => bad.test(part)));
}
