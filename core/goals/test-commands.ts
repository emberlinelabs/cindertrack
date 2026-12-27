import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { staysIn } from '../../adapters/fence.ts';

/** What runs tests, as far as many projects have it. One that is not here is not named as red, and that is all. */
const runner = new RegExp(`^(?:${[
  String.raw`(?:npm|pnpm|yarn|bun)(?:\s+run)?\s+test(?::[\w:-]+)?`,
  String.raw`node(?:\s+--[\w-]+(?:=\S+)?)*\s+--test`,
  String.raw`(?:(?:npx|bunx|yarn|pnpm(?:\s+exec)?)\s+)?(?:vitest|jest|mocha|ava|playwright\s+test)`,
  String.raw`(?:python3?\s+-m\s+)?(?:pytest|unittest)`, String.raw`(?:uv|poetry)\s+run\s+pytest`,
  String.raw`go\s+test`, String.raw`cargo\s+(?:nextest\s+run|test)`, String.raw`deno\s+(?:task\s+)?test`, String.raw`(?:dotnet|swift|mix)\s+test`,
  String.raw`(?:\./)?gradlew?\s+(?:\S+\s+)*?\S*[tT]est`, String.raw`(?:\./)?mvnw?\s+(?:\S+\s+)*?(?:test|verify)`,
  String.raw`(?:bundle\s+exec\s+)?(?:rspec|rake\s+test)`, String.raw`(?:\./)?(?:vendor/bin/)?phpunit`, String.raw`make\s+(?:test|check)`, 'tox', 'ctest',
].join('|')})(?=\\s|$)(.*)$`, 's');

/** The part of a line of the shell that runs tests, by what stands behind the runner; null where nothing does. */
function restOf(command: string): string | null {
  for (const part of command.split(/&&|\|\||;|\n/)) {
    // Names set for it alone stand before it.
    const found = part.trim().replace(/^(?:\w+=\S*\s+)+/, '').match(runner);
    if (found) return found[1]!;
  }
  return null;
}
export const isTest = (command: string): boolean => restOf(command) !== null;

/** With one of these a runner ends green and has run no test; a `PATH` set for it may name another runner. */
const hollow = /(?:^|\s)(?:list|-h|--help|--version|--list|--no-run|--collect-only|--passWithNoTests|--if-present|-DskipTests\S*)(?=[\s=]|$)|\bPATH=/;

/**
 * Test runs and nothing that could hide how they ended: no `||`, `;` or pipe. Some may follow each other with `&&`, also behind a `cd` that stays in `folder`.
 * shortcut: a filter that matches no test still ends green with some runners; to be read from their output if agents do that.
 */
export function onlyTests(command: string, folder: string): boolean {
  const went: string[] = [];
  const stays = (part: string): boolean => {
    went.push(/^cd\s+(["']?)([^"']+)\1$/.exec(part)?.[2] ?? '');
    return staysIn(folder, ...went);
  };
  const parts = command.split('&&').map((part) => part.trim().replace(/\s*2>&1$/, ''));
  return parts.some(isTest) && parts.every((part) => !/[;&|<>`\n]|\$\(/.test(part) && (/^cd\s/.test(part) ? stays(part) : isTest(part) && !hollow.test(part)));
}

/** Nothing says that it is only for some of them: a file, a folder, a name to look for. */
const runsAll = (command: string): boolean => (restOf(command) ?? '-').split(/\s+/).every((word) => word === '' || word === './...' || word === 'run' || (/^--?\w/.test(word) && !/^(?:-t|-k|-g|-run|--grep|--filter|--test-name-pattern|--testNamePattern)\b/.test(word)));

export interface TestRun {
  command: string;
  ok: boolean;
  at: number;
}
/**
 * The test commands that failed the last time they ran. One that ran all tests and passed since makes up for one that ran some.
 * shortcut: behind a pipe the shell tells how the last program ended, so such a run is not looked at; to be read from its output when agents run most of them so.
 */
export function stillRed(runs: TestRun[]): string[] {
  const seen = runs.filter(({ command }) => isTest(command) && !/(?<!\|)\|(?!\|)/.test(command)).toSorted((a, b) => a.at - b.at);
  const last = new Map(seen.map((run) => [run.command.trim(), run]));
  const green = [...last.values()].filter(({ ok, command }) => ok && runsAll(command));
  return [...last].filter(([command, { ok, at }]) => !ok && (runsAll(command) || !green.some((one) => one.at > at))).map(([command]) => command);
}

/** The one command that runs all tests of this folder, as its own files say it; null where there is none, or more than one kind. */
export function plainTests(folder: string): string | null {
  const text = (name: string): string | null => {
    try {
      return readFileSync(path.join(folder, name), 'utf8');
    } catch {
      return null;
    }
  };
  const has = (name: string) => existsSync(path.join(folder, name));
  const script = (): string | null => {
    try {
      const { scripts } = JSON.parse(text('package.json') ?? '{}') as { scripts?: { test?: unknown } };
      return typeof scripts?.test === 'string' && !/no test specified/.test(scripts.test) ? scripts.test : null;
    } catch {
      return null;
    }
  };
  const all = [
    script() !== null && (has('pnpm-lock.yaml') ? 'pnpm test' : has('yarn.lock') ? 'yarn test' : has('bun.lock') || has('bun.lockb') ? 'bun run test' : 'npm test'),
    text('Cargo.toml') !== null && 'cargo test',
    text('go.mod') !== null && 'go test ./...',
    (has('pytest.ini') || /^\[tool\.pytest/m.test(text('pyproject.toml') ?? '')) && 'pytest',
  ].filter((one) => one !== false);
  return all.length === 1 ? all[0]! : null;
}
