import { adapterSuite } from '../../testkit/suite.ts';
import { omp } from '../index.ts';
import { asks, begins, ends, makeWorld, startOf, words } from './help.ts';

const says = 'Voilà 🌱, is the café path clear?\u2028Clear 👩‍🌾.';
const world = makeWorld({
  talk: words(says),
  act: [begins('r1', 'read', { path: 'a.txt' }), ends('r1', 'read', 'a'), ...words('read')],
  hang: [{ runs: true }, begins('h1', 'bash', { command: 'sleep 600' }), { hold: 'stop' }],
  ask: [begins('b1', 'bash', { command: 'echo asked' }), asks('b1', 'bash', ['Command: echo asked']), ends('b1', 'bash', 'asked'), ...words('asked')],
  unknown: [begins('t1', 'teleport', { to: 'café' }), ends('t1', 'teleport', 'no'), ...words('no')],
});

adapterSuite('omp', () => omp, {
  start: () => startOf(world),
  talk: { text: 'talk', says },
  act: 'act',
  hang: 'hang',
  ask: { text: 'ask', answer: { kind: 'choice', choiceId: 'yes' } },
  unknownTool: { text: 'unknown', name: 'teleport' },
  limitMs: 20_000,
});
