import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after } from 'node:test';
import { agreeGit, idOf } from '../programs.ts';

/** One temporary folder for a test file, the home folder too. Git sees no settings of the person who runs the tests. */
export const temporary = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-git-')));
// A runner that was just ended may write its last.
after(() => rmSync(temporary, { recursive: true, force: true, maxRetries: 5 }));

const settings = path.join(temporary, 'gitconfig');
writeFileSync(settings, '[user]\n\tname = Person\n\temail = person@example.com\n[init]\n\tdefaultBranch = main\n[protocol "file"]\n\tallow = always\n');
Object.assign(process.env, { GIT_CONFIG_GLOBAL: settings, GIT_CONFIG_NOSYSTEM: '1', HOME: temporary, USERPROFILE: temporary });

let made = 0;
export function newFolder(name = 'folder'): string {
  const folder = path.join(temporary, `${made++}`, name);
  mkdirSync(folder, { recursive: true });
  return folder;
}

export function sh(folder: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: folder, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).replace(/\n$/, '');
}

export function put(folder: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
  writeFileSync(path.join(folder, file), text);
}

export const read = (folder: string, file: string): string => readFileSync(path.join(folder, file), 'utf8');

export function commit(folder: string, message: string, files: Record<string, string> = {}): string {
  for (const [file, text] of Object.entries(files)) put(folder, file, text);
  sh(folder, 'add', '-A');
  sh(folder, 'commit', '-q', '--allow-empty', '-m', message);
  return sh(folder, 'rev-parse', 'HEAD');
}

/** A repository with one commit. */
export function newRepository(files: Record<string, string> = { 'a.txt': 'one\n' }, name = 'project'): string {
  const folder = newFolder(name);
  sh(folder, 'init', '-q');
  commit(folder, 'first', files);
  return folder;
}

/** The person's checkout with a bare repository as its server, both at the same commit. */
export function newProject(files?: Record<string, string>, name?: string): { folder: string; server: string } {
  const folder = newRepository(files, name);
  const server = newFolder('server.git');
  sh(server, 'init', '-q', '--bare');
  sh(folder, 'remote', 'add', 'origin', server);
  sh(folder, 'push', '-q', '-u', 'origin', 'main');
  return { folder, server };
}

/** Somebody else commits to a branch on the server. */
export function pushFromElsewhere(server: string, files: Record<string, string>, branch = 'main'): string {
  const clone = newFolder('elsewhere');
  sh(clone, 'clone', '-q', '-b', branch, server, '.');
  const id = commit(clone, 'from elsewhere', files);
  sh(clone, 'push', '-q', 'origin', branch);
  return id;
}

const agreed = new Map<string, string[]>();
/** The person agrees to one more program that this repository names. */
export function agree(repository: string, ...parts: string[]): void {
  agreed.set(repository, [...(agreed.get(repository) ?? []), idOf(...parts)]);
  agreeGit(repository, agreed.get(repository)!);
}

/** One the person has agreed to. */
export function hook(repository: string, name: string, script: string): void {
  const file = path.join(repository.endsWith('.git') ? repository : path.join(repository, '.git'), 'hooks', name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/bin/sh\n${script}\n`);
  chmodSync(file, 0o755);
  agree(repository, name, readFileSync(file, 'utf8'));
}

const realGit = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();

/** Puts a script in Git's place for what is started from now on; in it, `$GIT` is Git itself. Returns what takes it away. */
export function replaceGit(script: string): () => void {
  const folder = newFolder('bin');
  writeFileSync(path.join(folder, 'git'), `#!/bin/sh\nGIT='${realGit}'\n${script}\n`, { mode: 0o755 });
  const before = process.env.PATH;
  process.env.PATH = `${folder}:${before}`;
  return () => void (process.env.PATH = before);
}

export const configure = (text: string): void => appendFileSync(settings, text);
