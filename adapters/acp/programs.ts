import { accessSync, constants, statSync } from 'node:fs';
import path from 'node:path';
import type { About, Found } from '../contract.ts';

/** Where a program is, by its name and the environment's PATH, or by its whole path. */
export function lookFor(program: string, environment: NodeJS.ProcessEnv): string | null {
  const places = path.isAbsolute(program) ? [program] : (environment.PATH ?? '').split(path.delimiter).filter(Boolean).map((folder) => path.join(folder, program));
  const endings = process.platform === 'win32' ? ['.exe', '.cmd', ''] : [''];
  for (const place of places.flatMap((one) => endings.map((ending) => one + ending))) {
    try {
      accessSync(place, constants.X_OK);
      if (statSync(place).isFile()) return place;
    } catch { /* the next one */ }
  }
  return null;
}

/** What gets a program onto this computer. One that npm would bring is of no use where npm is missing, and its page says what else there is. */
export const howToGet = (install: About['install'], environment: NodeJS.ProcessEnv): Found['toDo'] =>
  install?.command?.startsWith('npm ') && install.address && !lookFor('npm', environment) ? { address: install.address } : (install ?? null);
