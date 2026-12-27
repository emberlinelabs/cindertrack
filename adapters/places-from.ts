import path from 'node:path';

import type { Places, Side } from './places.ts';
import { commonForm } from './server-forms.ts';

/** Where an agent keeps its files, when names are enough to say it. */
export interface PlainSide {
  instructions?: string[];
  skills?: string[];
  /** Files and folders of a project from which it starts something by itself; texts in them do not count. */
  starts?: string[];
  servers?: { file: string; at: string[]; type?: boolean; off?: 'enabled' | 'disabled' };
}

/** Paths of the person begin with `~/`, those of a project are within it. */
export function placesFrom(id: string, label: string, { person = {}, project = {} }: { person?: PlainSide; project?: PlainSide }): Places | undefined {
  const sideOf = ({ instructions = [], skills = [], starts = [], servers }: PlainSide, whole: (place: string) => string): Side => {
    const files = instructions.map(whole);
    return {
      instructions: files.map((file) => [file]),
      ...(files[0] && { newInstructions: files[0] }),
      skills: skills.map(whole),
      starts: { code: starts.map(whole) },
      servers: servers
        ? [{ file: whole(servers.file), format: 'json', at: servers.at, form: commonForm({ type: servers.type, off: servers.off ? { field: servers.off, value: servers.off === 'disabled' } : null, streams: ['sse'], folder: false, fills: false }) }]
        : [],
    };
  };
  if (![person, project].some((side) => side.instructions?.length || side.skills?.length || side.servers)) return undefined;
  return {
    id, label,
    person: ({ home }) => sideOf(person, (place) => path.join(home, place.replace(/^~\//, ''))),
    project: (folder) => sideOf(project, (place) => path.join(folder, place)),
  };
}
