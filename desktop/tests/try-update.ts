// Whether the installed app really brings its own newer version, on the system this runs on: with two builds, and a page that answers as
// GitHub does. `node desktop/tests/try-update.ts <folder of the builds> <old> <new> [deb] [login]`, with builds made under `CINDERTRACK_TRY=1`.
// `deb`: that one of the two for Linux. `login`: the core is there before the app, as when the system has started it at login. It works with the data of whoever starts it, as an
// installed app does: that is for a computer nobody uses. With `--by-quitting` it keeps to a folder of its own, and takes the way of
// somebody who never presses and only quits, which only a Mac knows.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, copyFileSync, createReadStream, existsSync, globSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { chromium, type Page } from 'playwright-core';
import { reachCore, type Reached } from '../../core/command/reach.ts';

const [builds, old, next, ...how] = process.argv.slice(2) as [string, string, string, ...string[]];
const byQuitting = how.includes('--by-quitting');
if (!byQuitting && !process.env.CI) throw new Error('This installs the app and works with the data of whoever starts it. On a Mac that somebody uses, add --by-quitting.');
const place = mkdtempSync(path.join(tmpdir(), 'cindertrack-try-'));
const home = byQuitting ? path.join(place, 'data') : path.join(homedir(), '.cindertrack');
const door = 9333;
const began = Date.now();
const tell = (what: string) => console.log(`${((Date.now() - began) / 1000).toFixed(0).padStart(4)} s  ${what}`);

async function until<T>(what: string, look: () => Promise<T | null | undefined | false> | T | null | undefined | false, seconds = 60): Promise<T> {
  let last: unknown;
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await pause(250)) {
    const is = await Promise.resolve().then(look).catch((error) => void (last = error));
    if (is) return is;
  }
  throw new Error(`${what}: not after ${seconds} s`, { cause: last });
}

/** Installs it as a person would, and says what to start. */
function install(version: string): string {
  const of = (rest: string) => path.join(builds, `CinderTrack-${version}-${rest}`);
  if (process.platform === 'darwin') {
    execFileSync('ditto', ['-xk', of(`mac-${process.arch}.zip`), place]);
    return path.join(place, 'CinderTrack.app/Contents/MacOS/CinderTrack');
  }
  if (process.platform === 'win32') {
    execFileSync(of('win-x64.exe'), ['/S']);
    const [exe] = globSync('*/CinderTrack.exe', { cwd: path.join(process.env.LOCALAPPDATA!, 'Programs') });
    return path.join(process.env.LOCALAPPDATA!, 'Programs', exe!);
  }
  if (how.includes('deb')) {
    execFileSync('sudo', ['apt-get', 'install', '-y', path.resolve(of('linux-amd64.deb'))], { stdio: 'inherit' });
    return '/opt/CinderTrack/' + readdirSync('/opt/CinderTrack').find((name) => /^cindertrack/i.test(name) && statSync(path.join('/opt/CinderTrack', name)).mode & 0o100);
  }
  const file = path.join(place, 'CinderTrack.AppImage');
  copyFileSync(of('linux-x86_64.AppImage'), file);
  chmodSync(file, 0o755);
  return file;
}

function serve(): Promise<string> {
  const files = readdirSync(builds).filter((name) => name.startsWith(`CinderTrack-${next}-`));
  const sums = files.map((name) => `${createHash('sha256').update(readFileSync(path.join(builds, name))).digest('hex')}  ${name}\n`).join('');
  const { repository } = JSON.parse(readFileSync(path.join(import.meta.dirname, '../../package.json'), 'utf8')) as { repository: { url: string } };
  const release = { tag_name: `v${next}`, html_url: `${repository.url.replace(/^git\+/, '').replace(/\.git$/, '')}/releases/tag/v${next}` };
  const server = createServer((request, response) => {
    const name = path.basename(request.url!);
    tell(`asked for ${request.url}`);
    if (name === 'latest') return void response.end(JSON.stringify(release));
    if (name === 'SHA256SUMS.txt') return void response.end(sums);
    if (!files.includes(name)) return void response.writeHead(404).end();
    response.writeHead(200, { 'content-length': statSync(path.join(builds, name)).size });
    createReadStream(path.join(builds, name)).pipe(response);
  }).listen(0, '127.0.0.1');
  return once(server, 'listening').then(() => `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
}

const words = [`--remote-debugging-port=${door}`, ...(byQuitting ? [`--user-data-dir=${path.join(place, 'window')}`] : []), ...(process.platform === 'linux' ? ['--no-sandbox'] : [])];
const start = (program: string, from: string) => spawn(program, words, { env: { ...process.env, CINDERTRACK_TEST_RELEASES: from, ...(byQuitting ? { CINDERTRACK_HOME: home, CINDERTRACK_PORT: '3977' } : {}) }, stdio: 'inherit' });
const pageOf = () => until('the window', async (): Promise<Page | undefined> => (await chromium.connectOverCDP(`http://127.0.0.1:${door}`)).contexts()[0]!.pages().find((one) => one.url().startsWith('http')));
const coreOf = (version: string) => until(`a core of ${version}`, async (): Promise<Reached | null> => {
  const core = await reachCore(home, 0);
  return core?.standing.version === version ? core : null;
});

// All that it starts runs out of its folder.
if (byQuitting) process.on('exit', () => execFileSync('sh', ['-c', `pkill -f '${path.basename(place)}'; true`]));

const program = install(old);
const from = await serve();
tell(`installed: ${path.basename(program)}`);
if (how.includes('login')) {
  const its = path.join(path.dirname(program), process.platform === 'darwin' ? '../Resources' : 'resources');
  const { PATH, LANG } = process.env;
  const words = [path.join(its, 'core/node_modules/cindertrack/cindertrack.mjs'), 'start'];
  spawn(path.join(its, 'node/bin/node'), words, { env: { PATH, LANG, HOME: homedir(), CINDERTRACK_TEST_RELEASES: from, CINDERTRACK_HOME: home, ...(byQuitting && { CINDERTRACK_PORT: '3977' }) }, cwd: homedir(), detached: true, stdio: 'ignore' }).unref();
  await coreOf(old);
}
const app = start(program, from);
const page = await pageOf();
const core = await coreOf(old);
mkdirSync('try-update', { recursive: true });
// A terminal in which something goes on, as a sign of whether agents would: they live in the same way.
const beat = path.join(place, 'beat');
const line = process.platform === 'win32' ? `ping -t 127.0.0.1 > "${beat}"` : `while :; do date >> '${beat}'; sleep 1; done`;
const { address } = core.standing;
const post = async (where: string, body: object, token?: string) => {
  const answer = await fetch(address + where, { method: 'POST', headers: { ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) });
  assert.ok(answer.ok, `${where}: ${answer.status} ${await answer.clone().text()}`);
  return answer.json();
};
const { token } = await post('/api/pair', await core.call<{ code: string }>('POST', '/api/codes'));
// Without one the rest is still worth a look.
await post('/api/shells', { projectId: null, name: 'lives', line }, token).catch((error) => tell(`NO TERMINAL: ${error.message}`));
const hasBeat = await until('the terminal works', () => statSync(beat).size > 0, 15).catch((error) => void tell(`NO TERMINAL: ${error.message}`));
await page.evaluate(() => location.assign('/settings/server'));
const button = page.getByRole('button', { name: /Restart to update|Khởi động lại để cập nhật/ });
await button.waitFor({ timeout: 240_000 });
await page.screenshot({ path: `try-update/${process.platform}-ready.png` });
tell('it is fetched and ready');
const over = once(app, 'exit');
if (byQuitting) app.kill('SIGTERM');
else await button.click();
await over;
tell('the old one has gone');

if (byQuitting) {
  const plist = path.join(place, 'CinderTrack.app/Contents/Info.plist');
  await until('the newer app is in place', () => execFileSync('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', plist], { encoding: 'utf8' }).trim() === next);
  tell('the newer one lies in its place');
  start(program, 'http://127.0.0.1:9');
}
const newer = await coreOf(next);
tell(`its core answers: ${newer.standing.version}, in the app: ${newer.standing.inApp}`);
assert.equal(newer.standing.inApp, !how.includes('login'), 'one of the system stays one');
// On Windows there is none yet, and the installer would end it.
assert.ok(hasBeat || process.platform === 'win32');
if (hasBeat) {
  const { size } = statSync(beat);
  await until('the terminal goes on', () => statSync(beat).size > size, 8);
  tell('the terminal goes on');
  // The old programs are asked once more for something they have not done yet.
  const again = await fetch(`${newer.standing.address}/api/shells`, { headers: { authorization: `Bearer ${token}` } });
  tell(`terminals: ${JSON.stringify(((await again.json()) as { name: string; state: string }[]).map(({ name, state }) => `${name} ${state}`))}`);
  const second = await fetch(`${newer.standing.address}/api/shells`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ projectId: null, name: 'second' }) });
  assert.equal(second.status, 200, 'and one more can be opened');
}
if (process.platform === 'linux') {
  // Its words are passed on, but the door for this program is still held by what the old one started.
  await pause(4000);
  execFileSync('import', ['-window', 'root', 'try-update/linux-after.png']);
} else if (byQuitting) await (await pageOf()).screenshot({ path: `try-update/${process.platform}-after.png` });
assert.ok(existsSync(program));
console.log('PASSED');
process.exit(0);
