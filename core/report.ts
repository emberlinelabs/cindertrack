import { homedir, hostname, release, type, userInfo } from 'node:os';
import path from 'node:path';

import type { Report } from '../protocol/more-settings.ts';
import type { createAgents } from './agents.ts';
import { run } from './git/run.ts';
import { trueGit } from './git/true-git.ts';
import type { Route } from './http.ts';
import { root } from './programs.ts';
import type { Store } from './store/open.ts';
import { version } from './version.ts';

/** Of the log: a few errors with where they came from. More is seldom about the same thing, and does not fit into the address of an issue. */
const mostLines = 40;

export interface Known {
  /** Where the program lies: its own files keep their names. */
  program: string;
  /** Our data folder. */
  data: string;
  home: string;
  /** Of projects and chats. */
  folders: string[];
  /** Of the person, the computer and the projects. */
  names: string[];
}

const inPattern = (text: string) => text.replaceAll(/[\\^$.*+?()[\]{}|]/g, '\\$&');

/** Errors by their first line and where they came from. What stands between is another program's words, such as Git's about a branch or a file. */
function headsAndFrames(lines: string[]): string[] {
  const kept: string[] = [];
  let isAbove = false;
  for (const line of lines.toReversed()) {
    const isFrame = /^\s+at /.test(line);
    if (isFrame) isAbove = true;
    else if (/Error\b/.test(line)) isAbove = false;
    else if (isAbove) continue;
    const isOurs = isFrame ? !/\bnode:|<anonymous>/.test(line) : /^\S|^\s+\[cause\]: |^\s+(?:code|errno|syscall|why|status): '?[\w-]+'?,?$/.test(line);
    if (isOurs && !/^\W*$/.test(line)) kept.push(line);
  }
  return kept.toReversed();
}

/**
 * The log as strangers may read it: an issue is public. Out goes whatever tells of the person: folders, names, addresses, keys, and what another program or
 * an error quotes. Rather too much than too little; the person sees and changes what is left before it goes anywhere.
 */
export function forStrangers(log: string, { program, data, home, folders, names }: Known): string {
  const places: [string, string][] = [
    [`file://${program}${path.sep}`, ''], [`${program}${path.sep}`, ''], [data, '<data>'],
    ...folders.toSorted((a, b) => b.length - a.length).map((folder): [string, string] => [folder, '<project>']), [home, '~'],
  ];
  const known = names.filter((name) => name.length > 2).toSorted((a, b) => b.length - a.length).map(inPattern).join('|');
  const isName = known && new RegExp(`(?<![\\p{L}\\p{N}_])(?:${known})(?![\\p{L}\\p{N}_])`, 'giu');
  const clean = (line: string): string => {
    let text = line;
    for (const [place, sign] of places) if (place.length > 1) text = text.replaceAll(place, sign);
    if (/^\s+at /.test(line)) return text.replaceAll(/(<project>|~)[\\/][^\s:)]*/g, '$1/…');
    text = text
      .replace(/(ended with \d+|was killed|in time and was stopped|too much and was stopped|folder to run in|Command failed|fetch the new version): .*/, '$1: …')
      .replace(/(Unexpected \S+) .*(is not valid JSON|in JSON.*)/, '$1 … $2')
      .replaceAll(/"[^"]*"|“[^”]*”|'[^']*\s[^']*'/g, '"…"')
      .replaceAll(/\b[a-z][a-z\d+.-]*:\/\/\S+|\S+@\S+|\b\d{1,3}(?:\.\d{1,3}){3}\b(?::\d+)?|(?:[\da-f]{1,4}:){4,}[\da-f:]*|[\w.-]+\.(?:ts\.net|local)\b/gi, '<address>')
      .replaceAll(/\b(ENOTFOUND|EAI_AGAIN) \S+/g, '$1 <address>')
      .replaceAll(/(<project>|<data>[\\/][\w.-]+|~)[\\/](?:[^\s'":)]|\s(?=[^\s'":)]*[\\/.]))*/g, '$1/…')
      .replaceAll(/((?:key|token|secret|password)\w*["']?\s*[=:]|\bbearer)\s*\S+/gi, '$1 <key>')
      .replaceAll(/(?=[\w+=-]*\d)(?=[\w+=-]*[a-z])[\w+=-]{20,}/gi, '<key>')
      // A branch or a file of a project.
      .replaceAll(/(?<![\w.~>…/\\-])[\w.-]+(?:\/[\w.-]+)+/g, '…');
    return isName ? text.replaceAll(isName, '…') : text;
  };
  return headsAndFrames(log.split('\n')).slice(-mostLines).map((line) => clean(line).replace(/ \{$/, '')).join('\n');
}

interface ReportPorts {
  store: Store;
  agents: Pick<ReturnType<typeof createAgents>, 'installed' | 'named'>;
  data: string;
  /** What the server has complained of. */
  log(): string;
  /** As the account of the computer has the person written down. */
  person: string;
}

/** What goes into an issue about this app besides the person's own words. Nothing is sent from here. */
export function reportOn({ store, agents, data, log, person }: ReportPorts): { routes: Route[] } {
  return {
    routes: [{
      method: 'GET',
      path: '/api/report',
      for: 'device',
      async run() {
        const git = await run(trueGit(), ['--version'], root).then(({ out }) => /\d[\d.]*/.exec(String(out))?.[0], () => undefined);
        const labels = new Map((await agents.named()).map(({ id, label }) => [id, label]));
        const all = agents.installed().map(({ id, version }) => [labels.get(id) ?? id, version].filter(Boolean).join(' '));
        const projects = store.projects.list();
        const computer = hostname();
        return {
          body: {
            about: [
              `CinderTrack ${version}`, `${type()} ${release()} ${process.arch}`, `Node ${process.versions.node}`, `Git ${git ?? 'is not there'}`, `Agents: ${all.join(', ') || 'none'}`,
            ].join('\n'),
            log: forStrangers(log(), {
              program: root, data, home: homedir(),
              folders: [...projects.map(({ path }) => path), ...store.chats.lines().map(({ folder }) => folder)],
              names: [userInfo().username, computer, computer.split('.')[0]!, person, ...projects.map(({ name }) => name)],
            }),
          } satisfies Report,
        };
      },
    }],
  };
}
