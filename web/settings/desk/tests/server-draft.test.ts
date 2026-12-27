import { expect, test } from 'vitest';
import { draftOf, emptyDraft, serverOf } from '../server-draft.ts';

test('a server goes into the form and comes out the same, dots and all', () => {
  const local = { command: 'npx', args: ['-y', 'some server', '--key', '••••••ab'], env: { TOKEN: '••••••yz', HOME_OF: '${HOME}', EMPTY: '' }, folder: '/work' };
  const remote = { address: 'https://x.example/mcp?key=••••••ab', headers: { Authorization: 'Bearer ••••••ab', 'X-Team': '••••••' }, stream: 'sse' as const };
  for (const server of [local, remote, { command: 'x' }]) expect(serverOf(draftOf('a', server))).toEqual({ server });
});

test('variables are taken as a file of variables has them', () => {
  const env = '# mine\nexport A="b c"\n\nB=d=e\n  C=\'\'';
  expect(serverOf({ ...emptyDraft, line: 'x', env })).toEqual({ server: { command: 'x', env: { A: 'b c', B: 'd=e', C: '' } } });
});

test('what cannot be meant is named', () => {
  expect(serverOf(emptyDraft)).toEqual({ wrong: 'line' });
  expect(serverOf({ ...emptyDraft, line: 'npx "open' })).toEqual({ wrong: 'line' });
  expect(serverOf({ ...emptyDraft, line: 'x', env: 'no value' })).toEqual({ wrong: 'env' });
  expect(serverOf({ ...emptyDraft, kind: 'address', address: 'x.example' })).toEqual({ wrong: 'address' });
  expect(serverOf({ ...emptyDraft, kind: 'address', address: 'https://x.example', headers: 'nothing' })).toEqual({ wrong: 'headers' });
});
