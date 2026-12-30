import type { Master } from '../machines/ssh.ts';
import { commandsOn } from './command.ts';
import { filesOn } from './files.ts';
import { findOn } from './find.ts';
import { gitOn } from './git.ts';
import { reachOn } from './reach.ts';
import { terminal as terminalScript } from './scripts.ts';
import { lookAround, type System } from './system.ts';

export type Hands = ReturnType<typeof handsOn>;

/** A program that runs in the place of a shell here. */
export interface Program {
  program: string;
  words: string[];
}

/** Works on another computer over the connection that stands, with nothing of ours over there. `name`: how the person calls that computer. `terminal`: what shows this script in a terminal. */
export function handsOn({ master, name, terminal }: { master(): Pick<Master, 'start'> | null; name(): string; terminal?(script: string): Promise<Program> }) {
  let system: System | null = null;
  const reach = reachOn(master, name);
  return {
    /** To be called for each connection, before anything else is asked of it. */
    async begin(): Promise<void> {
      system = null;
      system = await lookAround(reach);
    },
    /** What that computer is; null while it is out of reach. */
    system: () => (master() === null ? null : system),
    name,
    /** A shell of the person in this folder, which first runs `line` if there is one. */
    terminal: (folder: string, line?: string): Promise<Program> => terminal!(terminalScript(folder, line)),
    /** For a project in this folder of it. */
    in: (root: string) => ({ files: filesOn(reach, root), find: findOn(reach, root), git: gitOn(reach, root), commands: commandsOn(reach, root, () => (master() === null ? null : system)) }),
  };
}
