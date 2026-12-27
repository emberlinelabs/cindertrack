import { readFileSync } from 'node:fs';
import path from 'node:path';
import { root } from './programs.ts';

export const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string };

/** Rises when a core and one of the version before can no longer speak with each other over the live line and `/api` (`machines/`). */
export const protocol = 1;
