import { tmpdir } from 'node:os';
import { z } from 'zod';

import type { OneQuestion } from '../contract.ts';
import { unreadEnd } from './events.ts';
import { modelsOf } from './models.ts';
import { startServer, trouble, type Server } from './server.ts';

const ItemSchema = z.object({ item: z.object({ type: z.literal('agentMessage'), text: z.string() }) });
const OverSchema = z.object({ turn: z.object({ status: z.string(), error: z.object({ message: z.string() }).nullish().catch({ message: unreadEnd }) }) }).catch({ turn: { status: 'failed', error: { message: unreadEnd } } });
const ThreadSchema = z.object({ thread: z.object({ id: z.string() }) });
const ConfigSchema = z.object({ config: z.object({ mcp_servers: z.record(z.string(), z.unknown()).nullish() }) });

/**
 * All that can be switched off of what gives the model a tool or tells it of the person, their files and their skills. `apply_patch` and the
 * search for tools stay in the list (0.174), but without a folder and without servers neither can do anything. The person's own `AGENTS.md` goes along: nothing
 * keeps Codex from sending it.
 */
const without = {
  features: Object.fromEntries(['shell_tool', 'unified_exec', 'multi_agent', 'multi_agent_v2', 'image_generation', 'goals', 'plugins', 'apps', 'memories', 'sleep_tool', 'browser_use', 'computer_use', 'tool_suggest', 'view_image'].map((name) => [name, false])),
  agents: { enabled: false },
  web_search: 'disabled',
  project_doc_max_bytes: 0,
  include_environment_context: false,
  include_permissions_instructions: false,
  include_apps_instructions: false,
  skills: { include_instructions: false },
};

/** One answer in a thread that Codex writes down nowhere. */
export async function answerOnce(environment: NodeJS.ProcessEnv, { model, order, text }: OneQuestion, stop: AbortSignal): Promise<string> {
  stop.throwIfAborted();
  const answer = Promise.withResolvers<string>();
  let said = '';
  const server: Server = await startServer({ environment, folder: tmpdir() }, {
    // It may do nothing, so whatever it asks for is refused.
    asked: ({ id }) => server.rpc.refuse(id, -32601, 'Not supported'),
    news(method, params) {
      if (method === 'item/completed') said = ItemSchema.safeParse(params).data?.item.text ?? said;
      if (method !== 'turn/completed') return;
      const { status, error } = OverSchema.parse(params).turn;
      if (status === 'completed') answer.resolve(said);
      else answer.reject(trouble('failed', error?.message ?? `The turn is ${status}`));
    },
    ended: answer.reject,
  });
  const onStop = () => answer.reject(stop.reason);
  stop.addEventListener('abort', onStop);
  const ask = async () => {
    const { rpc } = server;
    const { config } = ConfigSchema.parse(await rpc.request('config/read', { includeLayers: false }));
    const servers = Object.keys(config.mcp_servers ?? {}).map((name) => [name, { enabled: false }]);
    const { thread } = ThreadSchema.parse(await rpc.request('thread/start', {
      cwd: tmpdir(), ephemeral: true, environments: [], sandbox: 'read-only', approvalPolicy: 'never', baseInstructions: order, serviceTier: 'default', ...(model !== null && { model }),
      config: { ...without, ...(servers.length > 0 && { mcp_servers: Object.fromEntries(servers) }) },
    }));
    const effort = model === null ? undefined : (await modelsOf(rpc)).find(({ id }) => id === model)?.efforts[0];
    await rpc.request('turn/start', { threadId: thread.id, input: [{ type: 'text', text, text_elements: [] }], ...(effort && { effort }) });
  };
  ask().catch(answer.reject);
  try {
    return await answer.promise;
  } finally {
    stop.removeEventListener('abort', onStop);
    await server.end();
  }
}
