// Which CinderTrack a start leads to. It comes before any build, so it is plain JavaScript itself. The one that npm has put on a computer stays there
// through all updates from within the app: what stands here has to go with versions that come years later.
import fs from 'node:fs';
import path from 'node:path';

/** By number and not by letter; one before its release is older than the release. @param {string} one @param {string} other */
export function isOlder(one, other) {
  const [[a, aBefore], [b, bBefore]] = [one, other].map((version) => {
    const [, core = '', before] = /^v?([\d.]+)(?:-(.*))?/.exec(version) ?? [];
    return [core, before];
  });
  const order = (x, y) => x.localeCompare(y, 'en', { numeric: true });
  if (!a || !b) return false;
  if (a !== b) return order(a, b) < 0;
  if (aBefore === undefined || bBefore === undefined) return aBefore !== undefined && bBefore === undefined;
  return order(aBefore, bBefore) < 0;
}

/** What `core/update/notes.ts` keeps. Null: nothing was ever brought. @param {string} home */
function read(home) {
  try {
    const place = path.join(home, 'versions');
    return { place, state: fs.readFileSync(path.join(place, 'state'), 'utf8').trim(), note: JSON.parse(fs.readFileSync(path.join(place, 'note.json'), 'utf8')) };
  } catch {
    return null;
  }
}
/** Also where a folder lies behind a link. @param {string} one @param {string} other */
const isSame = (one, other) => fs.existsSync(one) && fs.realpathSync(one) === fs.realpathSync(other);

/**
 * An update from within the app lies in the data folder (`core/update/`). The command stays where npm has put it and leads there, unless npm has brought a
 * newer one since. Null: this one is to run. @param {string} root @param {string} home @returns {string | null}
 */
export function newestBeside(root, home) {
  // A checkout runs what stands in it.
  if (fs.existsSync(path.join(root, 'core'))) return null;
  const { state, note } = read(home) ?? {};
  // The one that did not hold is not started again.
  const wanted = (state === 'back' && note?.before) || note?.now;
  if (!wanted || !fs.existsSync(path.join(wanted.root, 'cindertrack.mjs')) || isSame(wanted.root, root)) return null;
  const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  // One that somebody went back from is newer and yet not wanted.
  const wasLeft = version !== wanted.version && [note.now, note.before, note.failed].some((one) => one?.version === version);
  return wasLeft || isOlder(version, wanted.version) ? wanted.root : null;
}

/** The watcher of `core/update/watch.ts`, for a version that was ended before it could show that it holds: it goes on being tried. @param {string} root @param {string} home @returns {string[] | null} */
export function watcherOf(root, home) {
  const { place, state, note } = read(home) ?? {};
  if (state !== 'trying' || !note.now?.root || !isSame(note.now.root, root)) return null;
  const [watch, start] = ['watch.sh', 'start'].map((name) => path.join(place, name));
  // Where the notes and the command are of two updates, one of them was cut off: then it is an ordinary start.
  return fs.existsSync(watch) && fs.existsSync(start) && fs.readFileSync(start, 'utf8').split('\n').includes(note.now.program) ? ['/bin/sh', watch, place] : null;
}
