import { accessSync, constants, statSync } from 'node:fs';
import path from 'node:path';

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
