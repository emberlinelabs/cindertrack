// Stands in for the command `cindertrack` on the other machine (`start`, `stop`, `status --json`, `pair --json`): it is of the version a test gives it.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const file = path.join(homedir(), '.cindertrack/door.json');
const note = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
const answers = note !== null && (await fetch(`${note.address}/health`).then((answer) => answer.ok, () => false));
const version = process.env.CT_TEST_VERSION;

const [name] = process.argv.slice(2);
if (name === 'status') console.log(JSON.stringify(answers ? { running: true, version, address: note.address } : { running: false, version }));
else if (name === 'pair') {
  const answer = await fetch(`${note.address}/api/codes`, { method: 'POST', headers: { authorization: `Bearer ${note.secret}` } });
  console.log(JSON.stringify(await answer.json()));
} else if (name === 'stop') {
  if (answers) {
    const { execFileSync } = await import('node:child_process');
    process.kill(Number(execFileSync('lsof', ['-nP', '-t', `-iTCP:${new URL(note.address).port}`, '-sTCP:LISTEN'], { encoding: 'utf8' })), 'SIGTERM');
    while (existsSync(file)) await new Promise((resolve) => setTimeout(resolve, 20));
  }
} else if (name === 'start') await import('../../main.ts');
