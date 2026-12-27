import { adapterSuite } from '../../testkit/suite.ts';
import { claude } from '../index.ts';
import { openWorld } from './world.ts';

const world = await openWorld();
const says = 'Crêpes, 🌧️ then crème';

adapterSuite('claude', () => claude, {
  start: () => world.start(),
  talk: { text: `say: ${says}`, says },
  act: 'run: echo hi\nsay: ok',
  hang: 'run: sleep 600',
  ask: { text: 'run: touch asked\nsay: ok', answer: { kind: 'choice', choiceId: 'once' } },
  unknownTool: { text: 'call: Teleport {"to":"café"}', name: 'Teleport' },
  limitMs: 30_000,
});
