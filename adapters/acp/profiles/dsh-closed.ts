import { closedWords } from '../../closed.ts';
import type { Closed } from '../../../protocol/commands.ts';

/**
 * A plugin for DSH that keeps it from what is closed to agents (`StartInput.closed`). In its sandbox DSH reads and runs without a question to us, so nobody
 * else could refuse it. As `closed.ts` has it for the others: its own tools and those of its servers in every mode, and a command that names such a place
 * wherever it is not told to run all of them. The plugin stands alone in a file, so it cannot use that code.
 * shortcut: of a command only what stands there as a path. What a script reads, a search through a folder above finds, or a pattern, a variable or an earlier
 * line of an open terminal stands for, nobody sees here. Behind our own fence (`fenced`) none of it can be reached.
 */
export const closedGuard = (closed: readonly Closed[], { folder, home, runsAll }: { folder: string; home: string; runsAll: boolean }): string => String.raw`import { realpathSync } from 'node:fs';
import path from 'node:path';
const { closed, folder, home, runsAll, words } = ${JSON.stringify({ closed: closed.map((one) => ({ folder: one.folder, open: one.open })), folder, home, runsAll, words: closedWords })};
/** Links followed, also where the end of it is not there yet. */
const real = (place) => {
  for (let at = place, rest = ''; ; rest = path.join(path.basename(at), rest), at = path.dirname(at)) {
    try { return path.join(realpathSync.native(at), rest); } catch { if (path.dirname(at) === at) return place; }
  }
};
const kept = closed.map((one) => ({ ...one, folder: real(one.folder) }));
const wholeOf = (place, from) => path.resolve(from, place.replace(/^file:\/\/(?:localhost)?(?=\/)/, '').replace(/^(?:~|\$HOME|\$\{HOME\})(?=[\/\\]|$)/, () => home));
const isClosed = (place, from) => {
  const whole = real(wholeOf(place, from));
  return kept.some((one) => {
    const below = path.relative(one.folder, whole).split(path.sep);
    return below[0] !== '..' && !path.isAbsolute(below.join(path.sep)) && !one.open.some((open) => open.split('/').every((part, at) => (part === '*' ? below[at] !== undefined : below[at] === part)));
  });
};
/** As it is written, and as a shell puts it together: "$HOME"/a, a\b. From each folder it goes to on its way. */
const namesClosed = (command, from) => {
  const plain = command.replace(path.sep === '/' ? /["'\\]/g : /["']/g, '');
  const places = [from];
  for (const [, to = '~'] of plain.matchAll(/(?:^|[\s;&|(])(?:cd|pushd|Set-Location)(?:[ \t]+-[^\s;&|()]*)*(?:[ \t]+([^\s;&|()]+))?(?=[\s;&|()]|$)/g)) places.push(wholeOf(to, places.at(-1)));
  const named = [...[command, plain].flatMap((text) => text.split(/[\s"'\x60=()<>|;&,]+/)), ...[...command.matchAll(/"([^"]*)"|'([^']*)'/g)].map(([, one, other]) => one ?? other)];
  return places.slice(1).some((place) => isClosed(place, from)) || [...new Set(named)].some((word) => (word.includes('/') || word.includes(path.sep)) && places.some((place) => isClosed(word, place)));
};
/** All that a tool is given, however it calls it and however deep it lies. What has several lines is no path. */
const textsIn = (given) => (typeof given === 'string' ? (given === '' || given.length > 4096 || given.includes('\n') ? [] : [given]) : typeof given === 'object' && given !== null ? Object.values(given).flatMap(textsIn) : []);
const shells = { bash: 'command', pwsh: 'command', terminal_open: 'command', terminal_send: 'text' };
const wantsClosed = (tool, given) => {
  if (shells[tool]) {
    if (runsAll) return false;
    const { [shells[tool]]: command, workdir, cwd } = given;
    const from = [workdir, cwd].find((one) => typeof one === 'string' && one !== '');
    return (from !== undefined && isClosed(from, folder)) || (typeof command === 'string' && namesClosed(command, from === undefined ? folder : wholeOf(from, folder)));
  }
  const patched = tool === 'apply_patch' && typeof given.input === 'string' ? [...given.input.matchAll(/^\p{White_Space}*\*\*\* (?:\w+ File|Move to): (.+?)\p{White_Space}*$/gmu)].map(([, place]) => place) : [];
  return [...patched, ...textsIn(given)].some((place) => isClosed(place, folder));
};
export const name = 'cindertrack-closed';
export const inject = ['tools'];
export const apply = (ctx) => {
  try {
    ctx.tools.guard(({ name: tool, arguments: said }) => (wantsClosed(tool, typeof said === 'object' && said !== null ? said : {}) ? words : undefined));
  } catch (error) {
    // DSH would go on without it, and nobody would know. The last line it writes is what the person is told.
    process.stderr.write('CinderTrack cannot keep this version of DSH out of its own data: ' + String(error).split('\n')[0] + '\n', () => process.exit(1));
  }
};
`;
