import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

import { createRules, hostOf, type Who } from '../rules.ts';

const web = '93.184.216.34';
const names: Record<string, string[]> = {
  'example.com': [web, '2606:2800:21f:cb07:6820:80da:af6b:8b2c'],
  'localhost': ['::1', '127.0.0.1'],
  'inside.example': ['127.0.0.1'],
  'router.example': ['192.168.1.1'],
  'half.example': [web, '10.0.0.5'],
  'mapped.example': ['::ffff:192.168.1.1'],
  'nas.local': ['192.168.1.20'],
  'office.example': ['10.1.2.3'],
  'cloud.example': ['169.254.169.254'],
  'over64.example': ['64:ff9b::5db8:d822'],
  'inside64.example': ['64:ff9b::7f00:1'],
};

function rulesWith(home = '/nowhere') {
  const turns = new Map<string, number>();
  return createRules({
    home,
    corePorts: () => [3010, 41000],
    projectPorts: async (projectId) => (projectId === 'p' ? [5173, 3010] : []),
    allowed: (projectId) => (projectId === 'p' ? ['nas.local', '10.9.9.9:8080', 'localhost:9000', '192.168.1.77', 'localhost'] : []),
    async resolve(host) {
      if (host !== 'flip.example') return names[host] ?? [];
      const turn = turns.get(host) ?? 0;
      turns.set(host, turn + 1);
      return turn === 0 ? [web] : ['127.0.0.1'];
    },
    ownNets: () => ['203.0.114.7/24', '2a01:4f8:1:2::5/64'],
  });
}

const open = null;
/** What an agent gets for each address: null for yes, else the code of the no. */
const forAgent: [address: string, code: string | null][] = [
  ['https://example.com/a?b=c', open],
  ['example.com', open],
  ['http://93.184.216.34/', open],
  ['http://[2606:2800:21f:cb07:6820:80da:af6b:8b2c]/', open],
  ['https://over64.example/', open],
  ['about:blank', open],
  // This project's own development server, by all its names.
  ['http://localhost:5173/', open],
  ['localhost:5173/list', open],
  ['127.0.0.1:5173', open],
  ['http://[::1]:5173/', open],
  ['http://0x7f000001:5173/', open],
  ['http://inside.example:5173/', open],
  // Other programs on this computer.
  ['http://localhost:5432/', 'closed'],
  ['http://127.0.0.1/', 'closed'],
  ['http://127.1:8000/', 'closed'],
  ['http://2130706433:8000/', 'closed'],
  ['http://0x7f000001:8000/', 'closed'],
  ['http://0177.0.0.1:8000/', 'closed'],
  ['http://0x7f.0.0.1:8000/', 'closed'],
  ['http://127.200.3.4:8000/', 'closed'],
  ['http://0.0.0.0:8000/', 'closed'],
  ['http://0:8000/', 'closed'],
  ['http://[::]:8000/', 'closed'],
  ['http://[::1]:8000/', 'closed'],
  ['http://[0:0:0:0:0:0:0:1]:8000/', 'closed'],
  ['http://[::ffff:127.0.0.1]:8000/', 'closed'],
  ['http://[::ffff:7f00:1]:8000/', 'closed'],
  ['http://[64:ff9b::7f00:1]:8000/', 'closed'],
  ['http://LOCALHOST.:8000/', 'closed'],
  ['http://any.localhost:8000/', 'closed'],
  ['http://inside.example:8000/', 'closed'],
  ['http://inside64.example:8000/', 'closed'],
  // The full-width digits and dots a browser reads as plain ones.
  ['http://１２７。０。０。１:8000/', 'closed'],
  // The home network and what only looks public.
  ['http://192.168.1.1/', 'closed'],
  ['http://3232235777/', 'closed'],
  ['http://0xC0A80101/', 'closed'],
  ['http://10.0.0.1/', 'closed'],
  ['http://172.16.0.1/', 'closed'],
  ['http://172.31.255.255/', 'closed'],
  ['http://172.32.0.1/', open],
  ['http://100.100.1.1/', 'closed'],
  ['http://169.254.169.254/latest/meta-data/', 'closed'],
  ['http://cloud.example/', 'closed'],
  ['http://router.example/', 'closed'],
  ['http://half.example/', 'closed'],
  ['http://mapped.example/', 'closed'],
  ['http://224.0.0.1/', 'closed'],
  ['http://255.255.255.255/', 'closed'],
  ['http://[fe80::1]/', 'closed'],
  ['http://[fd12:3456::1]/', 'closed'],
  ['http://[ff02::1]/', 'closed'],
  ['http://[2002:7f00:1::]/', 'closed'],
  ['http://[2001:0:7f00:1::]/', 'closed'],
  ['http://203.0.114.9/', 'closed'],
  ['http://203.0.114.7:8000/', 'closed'],
  ['http://[2a01:4f8:1:2::9]/', 'closed'],
  // What the person allowed for this project, and only that.
  ['http://nas.local:5000/', open],
  ['http://10.9.9.9:8080/', open],
  ['http://10.9.9.9:8081/', 'closed'],
  ['http://localhost:9000/', open],
  ['http://192.168.1.77/', open],
  // CinderTrack itself, whatever is allowed.
  ['http://localhost:3010/', 'own'],
  ['http://127.0.0.1:41000/', 'own'],
  ['http://[::ffff:127.0.0.1]:3010/', 'own'],
  ['http://inside.example:3010/', 'own'],
  ['http://203.0.114.7:3010/', 'own'],
  // Everything that is no web address.
  ['file:///etc/hosts', 'kind'],
  ['chrome://settings', 'kind'],
  ['chrome-extension://abcdefghijklmnop/page.html', 'kind'],
  ['devtools://devtools/bundled/inspector.html', 'kind'],
  ['view-source:http://localhost:5173/', 'kind'],
  ['javascript:alert(1)', 'kind'],
  ['data:text/html,<b>x</b>', 'kind'],
  ['ftp://example.com/', 'kind'],
  ['http://', 'no-address'],
  ['http://a b/', 'no-address'],
  ['http://nobody.example/', 'no-such-name'],
];

const codeOf = async (address: string, who: Who, projectId = 'p', home?: string) => {
  const verdict = await rulesWith(home).open(address, { who, projectId });
  return verdict.ok ? null : verdict.code;
};

test(`an agent and ${forAgent.length} addresses`, async () => {
  const found = await Promise.all(forAgent.map(async ([address]) => [address, await codeOf(address, 'agent')]));
  assert.deepEqual(found, forAgent);
});

test('what is allowed for one project is closed for another', async () => {
  for (const address of ['http://nas.local/', 'http://localhost:9000/', 'http://localhost:5173/']) assert.equal(await codeOf(address, 'agent', 'other'), 'closed', address);
});

test('the person opens anything but what is CinderTrack\'s own', async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'rules-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const home = path.join(folder, 'Data');
  mkdirSync(home);
  writeFileSync(path.join(home, 'cindertrack.db'), '');
  symlinkSync(home, path.join(folder, 'link'));
  mkdirSync(path.join(home, 'worktrees'));
  symlinkSync(path.join(home, 'cindertrack.db'), path.join(home, 'worktrees', 'leads-out'));
  mkdirSync(path.join(home, 'files/c'), { recursive: true });
  symlinkSync(path.join(home, 'cindertrack.db'), path.join(home, 'files/c/leads-out'));
  const at = (...parts: string[]) => pathToFileURL(path.join(folder, ...parts)).href;
  const wanted: [string, string | null][] = [
    ['http://192.168.1.1/', open],
    ['http://localhost:5432/', open],
    ['http://[fe80::1]/', open],
    ['http://localhost:3010/', 'own'],
    ['http://inside.example:41000/', 'own'],
    ['file:///etc/hosts', open],
    [at('page.html'), open],
    [at('Data'), 'own'],
    [at('Data', 'cindertrack.db'), 'own'],
    [at('Data', 'not-there-yet'), 'own'],
    [at('link', 'cindertrack.db'), 'own'],
    [at('Data', 'worktrees', 'shop', 'page.html'), open],
    [at('Data', 'loose', 'a', 'page.html'), open],
    [at('Data', 'files', 'c', 'page.html'), open],
    [at('Data', 'files'), 'own'],
    [at('Data', 'files', 'c', 'leads-out'), 'own'],
    [at('Data', 'people', 'ann', 'data', 'files', 'c', 'page.html'), 'own'],
    [at('Data', 'run', 'r', 'agent', 'page.html'), 'own'],
    [at('Data', 'worktrees'), 'own'],
    [at('Data', 'worktrees', '..', 'cindertrack.db').replace('/worktrees/', '/worktrees/x/../'), 'own'],
    [at('Data', 'worktrees', 'leads-out'), 'own'],
    [at('x', '..', 'Data', 'cindertrack.db').replace('/Data/', '/%44ata/'), 'own'],
    ['chrome://settings', 'kind'],
    ['javascript:alert(1)', 'kind'],
  ];
  const found = await Promise.all(wanted.map(async ([address]) => [address, await codeOf(address, 'person', 'p', home)]));
  assert.deepEqual(found, wanted);
});

test('a name is asked for each connection, and the connection goes to what was looked at', async () => {
  const rules = rulesWith();
  const agent = { who: 'agent', projectId: 'p' } as const;
  assert.deepEqual(await rules.connect('flip.example', 80, agent), { ok: true, addresses: [web] });
  const second = await rules.connect('flip.example', 80, agent);
  assert.equal(second.ok, false);
});

test('a no says what the person can do about it', async () => {
  const verdict = await rulesWith().open('http://192.168.1.1/', { who: 'agent', projectId: 'p' });
  assert.ok(!verdict.ok);
  assert.match(verdict.text, /192\.168\.1\.1:80.*person.*allow/);
});

test('a host is kept as it is compared', () => {
  assert.equal(hostOf('NAS.local'), 'nas.local');
  assert.equal(hostOf('http://nas.local:5000/x'), 'nas.local:5000');
  assert.equal(hostOf('nas.local:80'), 'nas.local:80');
  assert.equal(hostOf('0x7f000001:8000'), '127.0.0.1:8000');
  assert.equal(hostOf('[::1]:8000'), '[::1]:8000');
  assert.equal(hostOf('a b'), null);
  assert.equal(hostOf('file:///etc'), null);
});

test('a file outside the folders of an invited person is opened for nobody', async () => {
  const rules = createRules({ home: '/nowhere', mayOpen: (file) => file.startsWith('/theirs/'), corePorts: () => [], projectPorts: async () => [], allowed: () => [] });
  const person = { who: 'person', projectId: 'p' } as const;
  assert.equal((await rules.open('file:///theirs/a.html', person)).ok, true);
  for (const file of ['file:///owners/a.html', 'file:///theirs/../owners/a.html', 'file:///etc/hosts']) assert.equal((await rules.open(file, person)).ok, false, file);
});
