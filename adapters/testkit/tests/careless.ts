// Not a test by itself: `suite.test.ts` runs it and wants each of these adapters to fail the test named beside it.
import type { AgentEvent } from '../../../protocol/events.ts';
import type { Adapter, LiveAgent } from '../../contract.ts';
import { scriptedAdapter, type Script, type Step } from '../scripted.ts';
import { adapterSuite } from '../suite.ts';
import { model, situations } from './model.ts';

type Tell = (event: AgentEvent) => void;
const steps = model as Record<string, Step[]>;
const withScript = (change: Record<string, Step[]>): Adapter => scriptedAdapter({ ...steps, ...change } as Script);
const withTell = (change: (event: AgentEvent, tell: Tell) => void): Adapter => {
  const adapter = scriptedAdapter(model);
  return { ...adapter, open: (start, tell) => adapter.open(start, (event) => change(event, tell)) };
};
const withAgent = (change: (agent: LiveAgent) => Partial<LiveAgent>): Adapter => {
  const adapter = scriptedAdapter(model);
  return { ...adapter, open: async (start, tell) => { const agent = await adapter.open(start, tell); return { ...agent, ...change(agent) }; } };
};
const without = (text: string, type: AgentEvent['type']) => (steps[text] ?? []).filter((step) => !('type' in step && step.type === type));

const careless: Record<string, Adapter> = {
  'turn ends twice': withTell((event, tell) => { tell(event); if (event.type === 'turn-over') tell(event); }),
  'turn never ends': withScript({ talk: without('talk', 'turn-over') }),
  'words come twice': withTell((event, tell) => {
    if (event.type === 'words' && event.full) tell({ type: 'words', itemId: event.itemId, who: event.who, add: event.full });
    else tell(event);
  }),
  'letters cut': withTell((event, tell) => tell(event.type === 'words' ? { type: 'words', itemId: event.itemId, who: 'agent', add: Buffer.from(event.add ?? '').toString() } : event)),
  'ids used again': withTell((event, tell) => tell(JSON.parse(JSON.stringify(event).replace(/"([twha])\d+"/, '"$11"')))),
  'ids of the last run': (() => {
    const adapter = scriptedAdapter(model);
    return { ...adapter, open: (start, tell) => adapter.open(start, (event) => tell(JSON.parse(JSON.stringify(event).replace(/"([twha])[a-z0-9]+-(\d+)"/, '"$1$2"')))) };
  })(),
  'nameless person': withTell((event, tell) => tell(event.type === 'words' && event.who === 'person' ? { ...event, itemId: 'p' } : event)),
  'act left open': withTell((event, tell) => { if (event.type !== 'act' || event.state === 'running') tell(event); }),
  'stop not heard': withAgent(() => ({ stop: async () => {} })),
  'stop kept for later': withAgent((agent) => {
    let stopped = false;
    return {
      stop: async () => { stopped = true; await agent.stop(); },
      send: async (message) => { await agent.send(message); if (stopped) await agent.stop(); stopped = false; },
    };
  }),
  'taken back in words only': withAgent(() => ({ takeBack: async () => true })),
  'cuts nothing and says nothing': (() => {
    const adapter = scriptedAdapter(model);
    return { ...adapter, abilities: { ...adapter.abilities, cutBack: false } };
  })(),
  'process left': withAgent(() => ({ close: async () => {} })),
  'question forgotten': withTell((event, tell) => { if (event.type !== 'ask-over') tell(event); }),
  'late answer taken': withAgent((agent) => ({ answer: (askId, answer) => agent.answer(askId, answer).catch(() => {}) })),
  'any folder': (() => {
    const adapter = scriptedAdapter(model);
    return { ...adapter, open: (start, tell) => adapter.open({ ...start, folder: '/' }, tell) };
  })(),
  'unknown tool dropped': withScript({ unknown: without('unknown', 'act') }),
  'words of its own': withTell((event, tell) => tell(event.type === 'turn-over' ? ({ ...event, how: 'finished' } as unknown as AgentEvent) : event)),
};

const names = process.env.CARELESS!.split(',');
for (const name of names) adapterSuite(name, () => careless[name]!, { ...situations, limitMs: 1_000 });
