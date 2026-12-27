import { accessSync, constants, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * The folder of an invited person and the environment everything of theirs runs in. Both are for keeping apart, not for locking in: their agents
 * and terminals run as the same account of this computer as the owner's.
 */

export const placesOf = (folder: string) => ({
  /** Of their core. */
  data: path.join(folder, 'data'),
  /** Where their core listens. Its folder is this account's alone. */
  door: path.join(folder, 'data', 'door'),
  /** Their `HOME`, and the one folder in which they may begin projects. */
  work: path.join(folder, 'work'),
  tmp: path.join(folder, 'tmp'),
  bin: path.join(folder, 'bin'),
});

/**
 * All that is taken over from the owner's shell. Not a list of what to leave out: a key, a token or the socket of an agent for ssh has any name.
 * On a Mac `HOME` also leads `security`, `gh` and Git's helper away from the owner's keychain: they look for `Library/Keychains` below it.
 */
const taken = /^(PATH|SHELL|USER|LOGNAME|LANG|LC_\w+|TZ|TERM|COLORTERM|NODE_EXTRA_CA_CERTS|SSL_CERT_FILE|SSL_CERT_DIR|HTTPS?_PROXY|NO_PROXY|ALL_PROXY|CINDERTRACK_TEST_\w+)$/i;
/** Programs of ssh look for their files in the home the system knows of the account, whatever `HOME` says. */
const ofSsh = ['ssh', 'scp', 'sftp'];
const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

/** What is set for them and may not be set to anything else. */
export function ownEnvironment(folder: string): Record<string, string> {
  const { work, tmp, bin } = placesOf(folder);
  return {
    HOME: work,
    TMPDIR: tmp,
    CLAUDE_CODE_TMPDIR: tmp,
    // Claude puts this folder into the name of its entry in a keychain: two reasons not to find the owner's.
    CLAUDE_CONFIG_DIR: path.join(work, '.claude'),
    CODEX_HOME: path.join(work, '.codex'),
    PI_CODING_AGENT_DIR: path.join(work, '.pi', 'agent'),
    GH_CONFIG_DIR: path.join(work, '.config', 'gh'),
    GIT_CONFIG_GLOBAL: path.join(work, '.gitconfig'),
    // There Apple's Git names the helper that asks the keychain.
    GIT_CONFIG_NOSYSTEM: '1',
    // The owner's home may be a repository itself.
    GIT_CEILING_DIRECTORIES: folder,
    GIT_SSH_COMMAND: quoted(path.join(bin, 'ssh')),
  };
}

export const environmentOf = (owner: NodeJS.ProcessEnv, folder: string): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(Object.entries(owner).filter(([name]) => taken.test(name))),
  PATH: [placesOf(folder).bin, owner.PATH].filter(Boolean).join(path.delimiter),
  ...ownEnvironment(folder),
});

/** Makes what is missing, at every start of their core. What they have changed stays theirs. */
export function furnish(folder: string, name: string, owner: NodeJS.ProcessEnv): void {
  const { data, work, tmp, bin } = placesOf(folder);
  const { CLAUDE_CONFIG_DIR: claude, CODEX_HOME: codex } = ownEnvironment(folder);
  const ssh = path.join(work, '.ssh');
  for (const one of [folder, data, work, tmp, bin, claude!, codex!, ssh]) mkdirSync(one, { recursive: true, mode: 0o700 });

  const once = (file: string, text: string) => existsSync(file) || writeFileSync(file, text, { mode: 0o600 });
  // Without a name Git would take the one of the account, which is the owner's.
  const plain = name.replace(/["\\\r\n]/g, '');
  once(path.join(work, '.gitconfig'), `[user]\n\tname = "${plain}"\n\temail = "${path.basename(folder)}@cindertrack.invalid"\n`);
  once(path.join(ssh, 'config'), '');
  // A login shell sorts the search path anew and puts the system's own programs first.
  for (const file of ['.zprofile', '.bash_profile']) once(path.join(work, file), `export PATH=${quoted(bin)}:"$PATH"\n`);

  const keys = ['id_ed25519', 'id_ecdsa', 'id_rsa'].map((key) => `-o ${quoted(`IdentityFile="${path.join(ssh, key)}"`)}`).join(' ');
  for (const program of ofSsh) {
    const real = (owner.PATH ?? '').split(path.delimiter).map((one) => path.join(one, program)).find(canRun);
    if (real) writeFileSync(path.join(bin, program), `#!/bin/sh\nexec ${quoted(real)} -F ${quoted(path.join(ssh, 'config'))} ${keys} -o ${quoted(`UserKnownHostsFile="${path.join(ssh, 'known_hosts')}"`)} "$@"\n`, { mode: 0o700 });
  }
  leaveOut(folder, path.join(folder, 'work'));
}

/** Claude reads the instructions of every folder above the one it works in: of those above this one, which are the owner's, it is to read none. */
export function leaveOut(folder: string, place: string): void {
  const file = path.join(ownEnvironment(folder).CLAUDE_CONFIG_DIR!, 'settings.json');
  const above: string[] = [];
  for (let one = path.dirname(place); path.dirname(one) !== one; one = path.dirname(one)) above.push(path.join(one, 'CLAUDE.md'), path.join(one, 'CLAUDE.local.md'), path.join(one, '.claude', '**'));
  let settings: Record<string, unknown>;
  try {
    settings = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  } catch {
    // They are just writing it, or it is broken: it stays as it is.
    return;
  }
  const known = Array.isArray(settings.claudeMdExcludes) ? settings.claudeMdExcludes : [];
  const more = above.filter((one) => !known.includes(one));
  if (more.length > 0) writeFileSync(file, `${JSON.stringify({ ...settings, claudeMdExcludes: [...known, ...more] }, null, 2)}\n`, { mode: 0o600 });
}

function canRun(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
