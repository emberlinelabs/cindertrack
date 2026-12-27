import { z } from 'zod';

import { check, type Route } from '../http.ts';
import { Refusal } from '../refusal.ts';
import type { Settings } from '../settings.ts';
import type { Store } from '../store/open.ts';
import { noHands, type Simulator } from './simulator.ts';

const DoSchema = z.discriminatedUnion('do', [
  z.object({ do: z.literal('start') }),
  z.object({ do: z.literal('shut-down') }),
  z.object({ do: z.literal('install'), path: z.string().max(4096) }),
  z.object({ do: z.literal('launch'), app: z.string().max(300) }),
  z.object({ do: z.literal('open'), address: z.string().min(1).max(8000) }),
]);
const OwnSchema = z.object({ forAgents: z.boolean() });
const PictureSchema = z.object({ chatId: z.string() });

/** What the person does with the simulators. The pictures go over `/live/simulator`. */
export function simulatorRoutes({ simulator, store, settings }: { simulator: Simulator; store: Store; settings: Settings }): Route[] {
  const inProject = (projectId: string) => {
    if (!store.projects.list().some(({ id }) => id === projectId)) throw new Refusal(404, 'not-found', 'There is no such project.');
    return projectId;
  };
  const ownOf = (projectId: string) => ({ forAgents: settings.moreOf(projectId).simulator });

  return [
    { method: 'GET', path: '/api/simulator/there', for: 'device', run: async () => ({ body: { there: await simulator.couldBe() } }) },
    {
      // Where there is none, the answer says so in `why`, to be shown in place of a list.
      method: 'GET',
      path: '/api/simulator',
      for: 'device',
      async run() {
        try {
          return { body: { devices: await simulator.devices(), why: null, touch: await simulator.canTouch(), noHands } };
        } catch (error) {
          if (error instanceof Refusal && error.code === 'no-simulator') return { body: { devices: [], why: error.text, touch: false, noHands } };
          throw error;
        }
      },
    },
    {
      method: 'POST',
      path: '/api/simulator/:device',
      for: 'device',
      async run({ params, body }) {
        const id = params.device!;
        const act = check(DoSchema, body);
        if (act.do === 'start') await simulator.boot(id);
        else if (act.do === 'shut-down') await simulator.shutDown(id);
        else if (act.do === 'install') return { body: { app: await simulator.install(id, act.path) } };
        else if (act.do === 'launch') await simulator.launch(id, act.app);
        // The person opens what they like, as in their browser: no project is asked.
        else await simulator.open(id, act.address, { who: 'person', projectId: '' });
        return {};
      },
    },
    {
      method: 'POST',
      path: '/api/simulator/:device/picture',
      for: 'device',
      run: async ({ params, body }) => ({ body: { picture: await simulator.pictureFor(check(PictureSchema, body).chatId, params.device!) } }),
    },
    { method: 'GET', path: '/api/simulator/projects/:project', for: 'device', run: ({ params }) => ({ body: ownOf(inProject(params.project!)) }) },
    {
      method: 'POST',
      path: '/api/simulator/projects/:project',
      for: 'device',
      run({ params, body }) {
        const projectId = inProject(params.project!);
        settings.changeMore(projectId, { simulator: check(OwnSchema, body).forAgents });
        return { body: ownOf(projectId) };
      },
    },
  ];
}
