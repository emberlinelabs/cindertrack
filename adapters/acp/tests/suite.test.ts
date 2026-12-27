import { adapterSuite, type Situations } from '../../testkit/suite.ts';
import type { Profile } from '../profile.ts';
import { antigravity } from '../profiles/antigravity.ts';
import { cursor } from '../profiles/cursor.ts';
import { dsh } from '../profiles/dsh.ts';
import { grok } from '../profiles/grok.ts';
import { opencode } from '../profiles/opencode.ts';
import { ownProfile } from '../profiles/own.ts';
import { standIn } from './help.ts';

const kinds: Record<string, Profile> = { opencode, antigravity, dsh, cursor, grok, own: ownProfile({ name: 'own', command: 'replaced' }) };

for (const [kind, profile] of Object.entries(kinds)) {
  const { adapter, start, environment } = standIn(profile, kind);
  // What it can do is known once it has been asked.
  await adapter.find(environment);
  const [permission] = adapter.abilities.permissions;
  const situations: Situations = {
    start: () => start({ options: { model: null, effort: null, permission: permission!, fast: false } }),
    talk: { text: 'talk', says: 'Crêpes, 🌧️ then crème' },
    act: 'act',
    hang: 'hang',
    ask: { text: 'ask', answer: { kind: 'choice', choiceId: kind === 'dsh' ? 'allow-once' : 'once' } },
    unknownTool: { text: 'unknown', name: 'teleport' },
    limitMs: 20_000,
  };
  adapterSuite(kind, () => adapter, situations);
}
