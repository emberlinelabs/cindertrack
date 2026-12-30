import path from 'node:path';
import { FarFault } from './files.ts';
import type { FarPlace } from './far.ts';

/** Files in which a project says how to work in it, for all agents and for one. */
const guides = ['AGENTS.md', 'CLAUDE.md'];
const mostGuide = 32 * 1024;

/** What an agent is told before the first message when its project lies on another computer: where that is, how to work there, and what the project itself says of that. */
export async function wordsOf(place: FarPlace): Promise<string> {
  const { machine, root, system, git } = place;
  const top = await git.top().catch((error) => { if (error instanceof FarFault) return root; throw error; });
  const said: string[] = [];
  let left = mostGuide;
  for (const folder of foldersFrom(top, root)) {
    for (const name of guides) {
      const file = path.posix.join(folder, name);
      const text = (await textOf(place, file)).trim();
      // One often only leads to the other, or is a link to it.
      if (text === '' || /^@\S*AGENTS\.md$/.test(text) || said.some((one) => one.endsWith(text))) continue;
      const cut = text.length > left ? `${text.slice(0, left)}…\n(The rest: remote_read ${file})` : text;
      left -= Math.min(left, text.length);
      said.push(`${file} says:\n\n${cut}`);
    }
  }
  return [
    `Your project lies on another computer: ${machine} (${system.called}), in the folder ${root}. You reach it over SSH with the tools remote_read, remote_find, remote_edit, remote_write and remote_run, and paths are seen from that folder. Nothing of it is on the computer you run on, and you have no other tools for files and commands.`,
    ...said,
  ].join('\n\n');
}

/** From the top of the repository down to the project, each folder on the way. */
function foldersFrom(top: string, root: string): string[] {
  const below = path.posix.relative(top, root);
  if (below === '' || below.startsWith('..')) return [root];
  return [top, ...below.split('/').map((_, at, all) => path.posix.join(top, ...all.slice(0, at + 1)))];
}

/** Empty for one that is not there, or whose link leads away from here: that is nothing a project says of itself. */
async function textOf({ files }: FarPlace, file: string): Promise<string> {
  try {
    return String((await files.read(file, file)).bytes);
  } catch (error) {
    if (error instanceof FarFault) return '';
    throw error;
  }
}
