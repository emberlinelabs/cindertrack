import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { hostsIn, targetOf } from '../hosts.ts';

const folder = mkdtempSync(path.join(tmpdir(), 'cindertrack-hosts-'));
after(() => rmSync(folder, { recursive: true, force: true }));

test('a host typed by hand is a name, never an option or a command', () => {
  assert.deepEqual(targetOf(' studio '), { host: 'studio', user: null, port: null });
  assert.deepEqual(targetOf('alex@box.example:2222'), { host: 'box.example', user: 'alex', port: 2222 });
  assert.deepEqual(targetOf('[fe80::1%en0]:22'), { host: 'fe80::1%en0', user: null, port: 22 });
  for (const wrong of ['-oProxyCommand=touch /tmp/x', '-oProxyCommand=x', '-l', 'a@-oProxyCommand=x', '-F@host', 'box;ls', '$(ls)', '`ls`', 'a b', 'box\nls', 'box:0', 'box:99999', 'box:x', '', '@box', 'a@b@c', '[-x]', '[box]', '%h', '../x', 'é'])
    assert.equal(targetOf(wrong), null, wrong);
});

test('names come out of the config with what it includes, without patterns', () => {
  mkdirSync(path.join(folder, 'more'));
  const file = path.join(folder, 'config');
  writeFileSync(file, [
    '# Host not-this', 'Host studio  mac-mini # and not this', '  HostName 10.0.0.2', 'Host *.example !bad ?x *', 'host = "nas"', '  User alex',
    `Include ${folder}/more/*.conf ${folder}/none`, 'Match host foo', '  Port 3', 'Host -oProxyCommand=x studio',
  ].join('\n'));
  writeFileSync(path.join(folder, 'more/b.conf'), 'Host b1\r\nHost b2\r\n');
  // Including each other ends as well.
  writeFileSync(path.join(folder, 'more/a.conf'), `Host a1\nInclude ${file}\n`);
  assert.deepEqual(hostsIn(file), ['studio', 'mac-mini', 'nas', 'a1', 'b1', 'b2']);
  assert.deepEqual(hostsIn(path.join(folder, 'nowhere')), []);
});
