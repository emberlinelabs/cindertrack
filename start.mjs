// Starts the core, built where that is possible.
import { pathToFileURL } from 'node:url';
import { programAt } from './built.mjs';

const file = programAt('core/main');
// In place of this process, so that the list of processes names the build that is in use. Windows cannot.
// The flag keeps what nobody uses any more from piling up: measured with twenty chats, 65 MB of its own and not 140, for a start half a second
// later on a busy computer. A runner goes without it: there it would save 10 MB, and the first word would wait.
if (process.platform !== 'win32') process.execve(process.execPath, [process.execPath, ...process.execArgv, '--optimize-for-size', file, ...process.argv.slice(2)], process.env);
await import(pathToFileURL(file).href);
