import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { accountIn, hasAccounts, openOf, personsHome } from '../accounts.ts';
import { adapterIds, adapterOf } from '../index.ts';

const skip = process.platform === 'win32' && 'no links there';

function homes() {
  const top = realpathSync(mkdtempSync(path.join(tmpdir(), 'ct-accounts-')));
  const home = path.join(top, "Robin's home");
  const put = (name: string, text = name) => { const file = path.join(home, name); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };
  for (const name of ['.gitconfig', '.ssh/config', '.cindertrack/door.json', 'Library/Keychains/login.keychain-db', 'Library/Caches/one', '.gemini/GEMINI.md', '.gemini/config/skills/tides/SKILL.md', '.gemini/config/projects/one.json', '.gemini/antigravity-cli/antigravity-oauth-token', '.gemini/antigravity-cli/settings.json']) put(name);
  return { home, put, folder: path.join(home, '.cindertrack/accounts/antigravity/a1'), done: () => rmSync(top, { recursive: true, force: true }) };
}

test('an account has all of the home folder but the sign-in, the keychain and our own data', { skip }, () => {
  const { home, put, folder, done } = homes();
  try {
    accountIn('antigravity', folder, { HOME: home });
    const at = (name: string) => path.join(folder, name);
    assert.equal(readlinkSync(at('.gitconfig')), path.join(home, '.gitconfig'));
    assert.equal(readFileSync(at('.ssh/config'), 'utf8'), '.ssh/config');
    assert.equal(readFileSync(at('Library/Caches/one'), 'utf8'), 'Library/Caches/one');
    assert.equal(readFileSync(at('.gemini/config/skills/tides/SKILL.md'), 'utf8'), '.gemini/config/skills/tides/SKILL.md');
    for (const name of ['.cindertrack', 'Library/Keychains', '.gemini/antigravity-cli/antigravity-oauth-token', '.gemini/config/projects']) assert.ok(!existsSync(at(name)), name);

    // What the agent has written there stays, what the person has added or taken away since is followed.
    writeFileSync(at('.gemini/antigravity-cli/antigravity-oauth-token'), 'of a1');
    put('.npmrc');
    rmSync(path.join(home, '.gitconfig'));
    rmSync(path.join(home, '.gemini/GEMINI.md'));
    accountIn('antigravity', folder, { HOME: home });
    assert.equal(readFileSync(at('.gemini/antigravity-cli/antigravity-oauth-token'), 'utf8'), 'of a1');
    assert.equal(readFileSync(path.join(home, '.gemini/antigravity-cli/antigravity-oauth-token'), 'utf8'), '.gemini/antigravity-cli/antigravity-oauth-token');
    assert.ok(existsSync(at('.npmrc')));
    for (const name of ['.gitconfig', '.gemini/GEMINI.md']) assert.equal(lstatSync(at(name), { throwIfNoEntry: false }), undefined, name);

    rmSync(folder, { recursive: true, force: true });
    assert.ok(existsSync(path.join(home, '.ssh/config')), 'to take the account away leaves what it only linked to');
  } finally {
    done();
  }
});

test('what is odd in the home folder stops no account, nothing leads round in a circle, and nothing of the person is written over', { skip }, () => {
  const { home, put, done } = homes();
  try {
    symlinkSync('round', path.join(home, 'round'));
    put('.for-bash', 'mine');
    put('.gemini/AGENTS.md', 'mine');
    // The data folder on another disk, with a link to it at home, and one in a folder of `Library`.
    const disk = path.join(home, '../disk');
    mkdirSync(disk);
    symlinkSync(disk, path.join(home, 'data'));
    for (const folder of [path.join(home, 'data/accounts/antigravity/a1'), path.join(home, 'Library/Application Support/ct/accounts/antigravity/a1')]) {
      const at = (name: string) => path.join(folder, name);
      mkdirSync(at('.gemini'), { recursive: true });
      // As an account of the first version has it.
      symlinkSync(path.join(home, '.gemini/AGENTS.md'), at('.gemini/AGENTS.md'));
      for (const _ of [1, 2]) accountIn('antigravity', folder, { HOME: home });
      assert.ok(existsSync(at('.gitconfig')) && existsSync(at('Library/Caches/one')));
      assert.equal(lstatSync(at('round'), { throwIfNoEntry: false }), undefined);
      for (const name of ['data', 'Library/Application Support']) if (existsSync(at(name))) assert.ok(!realpathSync(folder).startsWith(realpathSync(at(name))), name);
      for (const name of ['.gemini/AGENTS.md', '.gemini/GEMINI.md', '.zshenv', '.for-bash']) assert.ok(lstatSync(at(name)).isFile(), `${name} is no link`);
      assert.equal(readFileSync(at('.gemini/AGENTS.md'), 'utf8'), 'mine');
      assert.deepEqual(readdirSync(folder).filter((name) => /\.\d+$/.test(name)), []);
    }
    for (const name of ['.for-bash', '.gemini/AGENTS.md']) assert.equal(readFileSync(path.join(home, name), 'utf8'), 'mine');
  } finally {
    done();
  }
});

test('commands of the agent are at home where the person is, in zsh and in bash', { skip }, () => {
  const { home, put, folder, done } = homes();
  try {
    put('.zshenv', 'export FROM_ZSHENV="$HOME"\n');
    put('mine.sh', 'export FROM_BASH_ENV="$HOME"\n');
    const given = { HOME: home, PATH: process.env.PATH, BASH_ENV: path.join(home, 'mine.sh') };
    const environment = { ...given, ...accountIn('antigravity', folder, given) };
    assert.equal(environment.HOME, folder);
    assert.deepEqual([personsHome(environment), personsHome(given)], [home, home]);
    const says = (shell: string, more: string) => execFileSync(shell, ['-c', `echo "$HOME|\${AGY_CLI_FORCE_FILE_TOKEN_STORAGE-none}|\${ZDOTDIR-none}|\$BASH_ENV|${more}"`], { env: environment, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
    const shells = [['/bin/zsh', '$FROM_ZSHENV'], ['/bin/bash', '$FROM_BASH_ENV']].filter(([shell]) => existsSync(shell!));
    assert.ok(shells.length > 0);
    for (const [shell, more] of shells) assert.equal(says(shell!, more!), `${home}|none|none|${given.BASH_ENV}|${home}`, shell);
  } finally {
    done();
  }
});

test('what an agent says it can do is what there is a folder for', async () => {
  for (const id of adapterIds()) assert.equal((await adapterOf(id)).abilities.accounts === true, hasAccounts(id), id);
  assert.equal(hasAccounts('__proto__'), false);
  assert.ok(openOf('antigravity').every((name) => !/token|settings/.test(name)));
});

function folders() {
  const top = realpathSync(mkdtempSync(path.join(tmpdir(), 'ct-accounts-')));
  const home = path.join(top, "Robin's home");
  const folder = path.join(home, '.cindertrack/accounts/claude/a1');
  mkdirSync(path.join(home, '.claude'), { recursive: true });
  const write = (file: string, value: unknown) => writeFileSync(file, JSON.stringify(value));
  const state = (at = home) => JSON.parse(readFileSync(path.join(at, '.claude.json'), 'utf8'));
  const start = (given: NodeJS.ProcessEnv = {}) => accountIn('claude', folder, { HOME: home, ...given });
  return { home, folder, write, state, start, done: () => rmSync(top, { recursive: true, force: true }) };
}

test('an account of Claude is its own folder: what the person set up is theirs for all, the sign-in and the chats are not', { skip }, () => {
  const { home, folder, write, start, done } = folders();
  try {
    for (const name of ['CLAUDE.md', '.credentials.json', 'history.jsonl']) write(path.join(home, '.claude', name), name);
    const set = start({ CLAUDE_CODE_OAUTH_TOKEN: 'of-the-shell' });
    assert.deepEqual(set, { CLAUDE_CONFIG_DIR: folder, CINDERTRACK_PERSONS_CLAUDE: path.join(home, '.claude'), ANTHROPIC_CONFIG_DIR: path.join(folder, 'anthropic'), CLAUDE_CODE_PLUGIN_CACHE_DIR: path.join(home, '.claude/plugins'), CLAUDE_CODE_OAUTH_TOKEN: '' });
    assert.equal(readFileSync(path.join(folder, 'CLAUDE.md'), 'utf8'), '"CLAUDE.md"');
    for (const name of ['.credentials.json', 'history.jsonl', 'projects', 'plugins']) assert.ok(!lstatSync(path.join(folder, name), { throwIfNoEntry: false }), name);

    // What nobody had yet is made through the link, and so for all.
    write(path.join(folder, 'settings.json'), { model: 'opus' });
    mkdirSync(path.join(folder, 'skills/tides'));
    assert.equal(readFileSync(path.join(home, '.claude/settings.json'), 'utf8'), '{"model":"opus"}');
    assert.ok(existsSync(path.join(home, '.claude/skills/tides')));

    // The person's own folder lies elsewhere now.
    const moved = path.join(home, 'moved');
    mkdirSync(moved);
    write(path.join(moved, 'CLAUDE.md'), 'moved');
    start({ CLAUDE_CONFIG_DIR: moved });
    assert.equal(readFileSync(path.join(folder, 'CLAUDE.md'), 'utf8'), '"moved"');

    rmSync(folder, { recursive: true, force: true });
    assert.ok(existsSync(path.join(home, '.claude/skills/tides')), 'to take the account away leaves what it only linked to');
  } finally {
    done();
  }
});

test('the tool servers and what was agreed to are taken over from the person, and what Claude wrote with the account stays', { skip }, () => {
  const { home, folder, write, state, start, done } = folders();
  try {
    const own = { hasCompletedOnboarding: true, oauthAccount: { emailAddress: 'robin@quay.example' }, userID: 'u', numStartups: 4, mcpServers: { tides: { command: 'tides' }, maps: { command: 'maps' } }, projects: { '/p': { hasTrustDialogAccepted: true, lastCost: 3, disabledMcpServers: ['maps'] } } };
    write(path.join(home, '.claude.json'), own);
    start();
    assert.deepEqual(state(folder), { hasCompletedOnboarding: true, mcpServers: own.mcpServers, projects: { '/p': { hasTrustDialogAccepted: true, disabledMcpServers: ['maps'] } } });
    assert.ok(!readFileSync(path.join(folder, 'carried.json'), 'utf8').includes('command'), 'a server may hold a key');

    // Claude writes its own, and the person adds a server with this account and switches one on.
    const its = { ...state(folder), oauthAccount: { emailAddress: 'work@quay.example' } };
    its.mcpServers.extra = { command: 'extra' };
    its.projects['/p'].disabledMcpServers = [];
    write(path.join(folder, '.claude.json'), its);
    start();
    assert.deepEqual(state(folder), its, 'nothing changed in theirs, so nothing here');

    write(path.join(home, '.claude.json'), { ...own, mcpServers: { tides: { command: 'tides', args: ['-v'] } } });
    // Claude is writing.
    mkdirSync(path.join(folder, '.claude.json.lock'));
    start();
    assert.deepEqual(state(folder), its);
    rmSync(path.join(folder, '.claude.json.lock'), { recursive: true });
    start();
    assert.deepEqual(state(folder), { ...its, mcpServers: { tides: { command: 'tides', args: ['-v'] }, extra: { command: 'extra' } } });
    assert.ok(!existsSync(path.join(folder, '.claude.json.lock')));
    assert.deepEqual(state().oauthAccount, own.oauthAccount);

    // Half a file is not written over.
    writeFileSync(path.join(folder, '.claude.json'), '{"oauth');
    write(path.join(home, '.claude.json'), own);
    start();
    assert.equal(readFileSync(path.join(folder, '.claude.json'), 'utf8'), '{"oauth');
  } finally {
    done();
  }
});
