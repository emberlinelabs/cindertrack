// How a commit and a branch are named here: AGENTS.md, "Commits and branches". The hooks beside this file ask it, and so does GitHub for a pull request.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const kinds = ['feat', 'fix', 'perf', 'refactor', 'test', 'docs', 'build', 'ci', 'chore', 'revert'];
// CinderTrack itself names them `bugfix/…` and `goal/…`.
const branchKinds = [...kinds, 'bugfix', 'goal', 'release'];
const longest = 100;

/** What is wrong with the first line of a commit, which is also the title of a pull request. */
export function faultsOfTitle(title) {
  // Git and GitHub write these themselves.
  if (/^(?:Merge |Revert "|(?:fixup|squash|amend)! )/.test(title)) return [];
  const [, kind, , says] = /^([^\s:(!]+)(\([a-z0-9][a-z0-9-]*\))?!?: (\S.*)$/.exec(title) ?? [];
  if (!kind) return [`"${title}" is not of the form "fix: what is different now"`];
  return [
    !kinds.includes(kind) && `"${kind}" is none of ${kinds.join(', ')}`,
    title.length > longest && `the first line has ${title.length} characters, and may have ${longest}`,
    says.endsWith('.') && !says.endsWith('..') && 'the first line ends without a full stop',
  ].filter(Boolean);
}

/** `text` as Git hands it over, with the lines that it takes out again. */
export function faultsOfMessage(text) {
  const [title = '', second = '', ...body] = text.split(/^# -+ >8 -+$/m)[0].split('\n').filter((line) => !line.startsWith('#')).join('\n').trim().split('\n').map((line) => line.trimEnd());
  if (!title) return [];
  return [
    ...faultsOfTitle(title),
    second && 'the second line stays empty',
    // An address cannot be cut in two.
    body.some((line) => line.length > longest && line.includes(' ', 1) && !/https?:\/\//.test(line)) && `a line of the body has more than ${longest} characters`,
    /^co-authored-by:.*\b(?:claude|anthropic|codex|openai|copilot|gemini|cursor|opencode|agent|bot)\b|^\W*generated (?:with|by) /im.test(text) && 'no line names an agent as author',
  ].filter(Boolean);
}

export function faultsOfBranch(name) {
  // The button of GitHub that takes a pull request back names its branch so.
  if (name === 'main' || /^revert-\d+-/.test(name)) return [];
  const [, kind, rest] = /^([^/]+)\/(.+)$/.exec(name) ?? [];
  if (!kind) return [`"${name}" is not of the form "fix/a-few-words"`];
  return [
    !branchKinds.includes(kind) && `"${kind}/" is none of ${branchKinds.map((one) => `${one}/`).join(', ')}`,
    !/^[\p{Ll}\p{Lo}\d]+(?:[.-][\p{Ll}\p{Lo}\d]+)*$/u.test(rest) && `"${rest}" has more in it than small letters, digits and single hyphens`,
  ].filter(Boolean);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , what, given] = process.argv;
  let faults = [];
  if (what === 'message') faults = faultsOfMessage(readFileSync(given, 'utf8'));
  // A line for each branch that is pushed: ours, its commit, theirs, its commit. One of zeros takes theirs away.
  else if (what === 'push') faults = readFileSync(0, 'utf8').split('\n').map((line) => line.split(' ')).filter(([, ours, theirs]) => theirs?.startsWith('refs/heads/') && !/^0+$/.test(ours)).flatMap(([, , theirs]) => faultsOfBranch(theirs.slice('refs/heads/'.length)));
  // `BRANCH` is empty where the branch lies in somebody else's copy: how it is called there is their affair.
  else if (what === 'pull-request') faults = [...faultsOfTitle(process.env.TITLE ?? ''), ...(process.env.BRANCH ? faultsOfBranch(process.env.BRANCH) : [])];
  else throw new Error('usage: node .githooks/names.mjs message <file> | push | pull-request');
  if (faults.length > 0) {
    console.error(`${faults.map((fault) => `- ${fault}`).join('\n')}\nAGENTS.md, "Commits and branches", says how they are named.`);
    process.exitCode = 1;
  }
}
