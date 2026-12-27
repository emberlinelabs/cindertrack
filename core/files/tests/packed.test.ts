import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { packedIn } from '../packed.ts';
import { openProject, refused } from './help.ts';

const python = (code: string, ...words: string[]) => execFileSync('python3', ['-I', '-c', `import sys, zipfile\n${code}`, ...words]);

test('what is in an archive, by name, size and time; also of 70,000 files; damaged ones are refused', { skip: process.platform === 'win32' }, async (t) => {
  const { places, folder } = openProject(t);
  const room = await places.room(folder);
  const at = (name: string) => path.join(folder, name);
  const look = async (name: string) => packedIn(places, await places.at(room, name));
  python(`
z = zipfile.ZipFile(sys.argv[1], 'w', zipfile.ZIP_DEFLATED)
z.writestr(zipfile.ZipInfo('src/', (2024, 2, 3, 4, 5, 6)), '')
z.writestr(zipfile.ZipInfo('src/café.txt', (2024, 2, 3, 14, 5, 6)), 'x' * 5000)
z.writestr('../../etc/passwd', 'x')
z.comment = b'said behind the end'
z.close()`, at('a.zip'));
  const { count, entries } = await look('a.zip');
  assert.equal(count, 3);
  assert.deepEqual(entries.slice(0, 2), [{ name: 'src/', size: 0, at: '2024-02-03T04:05', isLocked: false }, { name: 'src/café.txt', size: 5000, at: '2024-02-03T14:05', isLocked: false }]);
  assert.equal(entries[2]!.name, '../../etc/passwd');

  python(`
z = zipfile.ZipFile(sys.argv[1], 'w')
for n in range(70000): z.writestr(str(n), '')
z.close()`, at('many.zip'));
  const many = await look('many.zip');
  assert.deepEqual([many.count, many.entries.length, many.entries[9999]!.name], [70_000, 10_000, '9999']);

  python('zipfile.ZipFile(sys.argv[1], "w").close()', at('empty.zip'));
  assert.deepEqual(await look('empty.zip'), { count: 0, entries: [] });
  const whole = readFileSync(at('a.zip'));
  writeFileSync(at('none.zip'), 'no archive');
  writeFileSync(at('half.zip'), whole.subarray(0, whole.length - 60));
  // A program that unpacks itself has the archive behind it.
  writeFileSync(at('itself.zip'), Buffer.concat([Buffer.alloc(300, 1), whole]));
  assert.equal((await look('itself.zip')).entries.length, 3);
  for (const name of ['none.zip', 'half.zip']) await refused(look(name), 'no-archive');
});
