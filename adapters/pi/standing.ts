import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { StartInput } from '../../protocol/commands.ts';

/**
 * Pi and its kin are given their words and skills with each process, and these stand before all else: others would throw the prompt cache of the
 * whole chat away. So what its session was begun with stays (`standing`), and what is new goes into the session, ahead of a message.
 */
export function createWords(start: StartInput) {
  const standing = start.begunWith ?? start;
  const newer = [start.preface !== standing.preface && start.preface, asWords(start.skills.filter(({ id }) => !standing.skills.some((skill) => skill.id === id)))].filter(Boolean).join('\n\n');
  /**
   * What did not go with a command lies there: the chat may rest before a message comes, and the core takes it for told once the model has answered.
   * shortcut: a branch made before that message never hears it, and newer words come beside those that wait, not in their place, until somebody misses it.
   */
  const file = start.outputs && path.join(start.outputs, `ahead-${start.adapter}.txt`);
  // A new session is told all of it by the core.
  if (file && !start.resume) rmSync(file, { force: true });
  let told = file && existsSync(file) ? readFileSync(file, 'utf8') : '';
  const add = (text?: string) => { if (text && !told.includes(text)) told = told ? `${told}\n\n${text}` : text; };
  if (start.prefaceTold === false) add(newer);
  add(start.told);
  return {
    standing,
    /** A summary leaves out what was told. After this process the core sees to it (`prefaceTold`). */
    folded() { add(newer); },
    /** A command goes out as it is: behind other words it would be none. */
    leftOut() {
      if (!file || !told) return;
      mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      writeFileSync(file, told, { mode: 0o600 });
    },
    /** The message behind what has to be told. `taken`: the agent has it. */
    ahead(message: string): { message: string; taken(): void } {
      const now = told;
      return {
        message: now ? `${now}\n\n${message}` : message,
        taken() {
          // Where the agent compacted before it took the message, something was added, and that is still to be told.
          told = told.slice(now.length).trimStart();
          if (file && now) rmSync(file, { force: true });
        },
      };
    },
  };
}

/** Skills that the agent does not list itself, in the way Pi lists its own. */
function asWords(skills: StartInput['skills']): string {
  if (skills.length === 0) return '';
  const lines = skills.map(({ id, folder }) => {
    const file = path.join(folder, 'SKILL.md');
    // On its line, in quotes, or folded over the lines below.
    const [, words = ''] = (existsSync(file) && /^description:(?:[ \t]*[>|][+-]?(?=\r?\n))?(.*(?:\r?\n[ \t]+.*)*)/m.exec(readFileSync(file, 'utf8'))) || [];
    const description = words.replace(/\s+/g, ' ').trim().replace(/^(['"])(.*)\1$/, '$2');
    return `- ${id} (${file})${description ? `: ${description}` : ''}`;
  });
  return `More skills for some kinds of work. Before such work, read the file of the one that fits:\n${lines.join('\n')}`;
}
