import { adapterSuite } from '../../testkit/suite.ts';
import { kinds, standIn } from './help.ts';

/** Every card that comes with the app, against a program that prints what the documents of its agent show. */
for (const kind of kinds) {
  const { adapter, start } = standIn(kind);
  adapterSuite(`card ${kind}`, () => adapter, {
    start: () => start(),
    talk: { text: 'talk', says: 'Crêpes, 🌧️ then crème' },
    act: 'act',
    hang: 'hang',
    ...(!adapter.abilities.seen && { unknownTool: { text: 'unknown', name: 'teleport' } }),
    limitMs: 30_000,
  });
}
