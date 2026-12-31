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
