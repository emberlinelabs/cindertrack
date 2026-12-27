import type { z } from 'zod';
import {
  CopyBackWishSchema, CopyWishSchema, MakeWishSchema, PasteWishSchema, PluginRunWishSchema, QuickCommandWishSchema, QuickPromptWishSchema, RemoveWishSchema, ServerAskWishSchema, ServerBackWishSchema, ServerCopyWishSchema, ServerWishSchema, TextWishSchema,
  TurnWishSchema, type CopyLine, type DeskAgent,
} from '../../protocol/agent-files.ts';
import { CheckupWishSchema, CloudWishSchema, HabitWishSchema, OwnRuleWishSchema } from '../../protocol/agent-own.ts';
import { HookDropWishSchema, HookTryWishSchema, HookTurnWishSchema, HookWishSchema } from '../../protocol/hooks.ts';
import { newId } from '../../protocol/ids.ts';
import { check, type Asked, type Route } from '../http.ts';
import { askServer } from './ask-server.ts';
import { listCommands, listPrompts, writeCommand, writePrompt } from './commands.ts';
import { copiesIn } from './copies.ts';
import type { Desk } from './desk.ts';
import { differsOf } from './differs.ts';
import { checkUp, inCloud, readHabits, writeHabits } from './habits.ts';
import { changeOwnRules, listOwnRules } from './own-rules.ts';
import { dropHook, listHooks, tryHook, turnHook, whoseHook, writeHook } from './hooks.ts';
import { copyHelper, listHelpers, makeHelper, turnHelper } from './helpers.ts';
import { ownAgentsOf } from './own-agents.ts';
import { covers, lookAt, projectOf, type World } from './places.ts';
import { readPasted } from './pasted.ts';
import { listPlugins, pluginLine, runProgram, turnOnly, turnPlugin, type RunProgram } from './plugins.ts';
import { copyServer, listServers, openServer, removeServer, turnServer, writeServer } from './servers.ts';
import { copySkill, listSkills, makeSkill, turnSkill } from './skills.ts';
import { copyInstructions, listInstructions, readText, removeText, writeText } from './texts.ts';
import { Refusal } from '../refusal.ts';
import type { RunSeen } from '../sign-in.ts';
import type { TrustOf } from '../trust.ts';

/** `/api/agent-files/…`: the agents' own files. `project` names the project one looks at; without it there is only the person's side. */

const long = 2 * 1024 * 1024;

export function agentFileRoutes({ world, trust, run = runProgram(world.environment), runSeen }: { world: World; trust?: Pick<TrustOf, 'byHand' | 'letsLoad'>; run?: RunProgram; runSeen?: RunSeen }): Route[] {
  const copies = copiesIn(world.data);
  const deskOf = (id: string | null): Desk => ({ look: lookAt(world, id), copies });

  const get = (name: string, answer: (desk: Desk, asked: Asked) => unknown): Route => ({
    method: 'GET',
    path: `/api/agent-files/${name}`,
    for: 'device',
    run: async (asked) => ({ body: await answer(deskOf(asked.query.get('project')), asked) }),
  });
  type Act<T extends z.ZodType> = (desk: Desk, sent: z.infer<T>, asked: Asked) => unknown;
  /** Runs or asks something and writes nothing of the person's: what comes into the project meanwhile is somebody else's. */
  const start = <T extends z.ZodType<{ project: string | null }>>(name: string, schema: T, act: Act<T>): Route => ({
    method: 'POST',
    path: `/api/agent-files/${name}`,
    for: 'device',
    takes: long,
    async run(asked) {
      const sent = check(schema, asked.body);
      return { body: (await act(deskOf(sent.project), sent, asked)) ?? {} };
    },
  });
  const post = <T extends z.ZodType<{ project: string | null }>>(name: string, schema: T, act: Act<T>, theirs?: (desk: Desk, sent: z.infer<T>) => ReturnType<typeof turnOnly>): Route =>
    start(name, schema, (desk, sent, asked) => (sent.project !== null && trust ? trust.byHand(sent.project, () => act(desk, sent, asked), theirs?.(desk, sent)) : act(desk, sent, asked)));

  /** Servers that were taken away, the last ones last. In the memory only: they may hold secrets, and the file has its copy. */
  const waysBack = new Map<string, () => void>();
  const noteOf = ({ look }: Desk, id: string | undefined) => {
    const note = copies.list().find((one) => one.id === id);
    if (!note || !covers(look, note.path)) throw new Refusal(404, 'not-found', 'There is no such copy any more.');
    return note;
  };

  return [
    get('agents', ({ look }) =>
      look.parts.map(({ agent: { id, label }, side: of, at }): DeskAgent => ({
        id, label, side: of,
        instructions: Boolean(at.newInstructions), helpers: Boolean(at.helpers), skillSwitch: Boolean(at.skillSwitches), plugins: Boolean(at.plugins),
        pluginActs: runSeen && at.pluginActs ? { example: at.pluginActs.example, source: at.pluginActs.source?.example ?? null } : null,
        servers: at.servers.map(({ file, form }) => ({ file, folder: form.folder, streams: form.streams, fills: form.fills })),
      })),
    ),
    get('instructions', listInstructions),
    get('skills', listSkills),
    get('helpers', listHelpers),
    get('as', async ({ look }, { query }) => {
      const agent = query.get('agent') ?? '';
      const own = ownAgentsOf(look, agent).map(({ name, about, side }) => ({ name, about, side }));
      const brought = (await world.agentsOf?.(agent, query.get('project'))) ?? [];
      return { all: [...own, ...brought.filter(({ name }) => !own.some((one) => one.name === name))] };
    }),
    get('servers', listServers),
    get('plugins', (desk) => listPlugins(desk, run)),
    get('commands', listCommands),
    get('prompts', listPrompts),
    get('hooks', listHooks),
    get('habits', (desk, { query }) => readHabits(desk, query.get('agent') ?? '', query.get('names') !== 'no')),
    get('text', (desk, { query }) => readText(desk, check(TextWishSchema.shape.path, query.get('path')))),
    post('text', TextWishSchema, (desk, sent) => writeText(desk, sent.path, sent.version, sent.text)),
    post('make', MakeWishSchema, (desk, sent) => (sent.kind === 'skill' ? makeSkill : makeHelper)(desk, sent.to, sent)),
    post('copy', CopyWishSchema, (desk, sent) => ({ instructions: copyInstructions, skill: copySkill, helper: copyHelper })[sent.kind](desk, sent.path, sent.to)),
    post('remove', RemoveWishSchema, (desk, sent) => removeText(desk, sent.path, sent.version)),
    post('turn', TurnWishSchema, (desk, sent) => {
      if (sent.kind === 'skill') return turnSkill(desk, sent.path, sent.agent, sent.side, sent.on);
      if (sent.kind === 'helper') return turnHelper(desk, sent.path, sent.on);
      if (sent.kind === 'server') return turnServer(desk, sent.spot, sent.on);
      return turnPlugin(desk, sent, sent.on, run);
    }, (desk, sent) => (sent.kind === 'plugin' ? turnOnly(desk, sent, sent.on) : undefined)),
    start('plugins/run', PluginRunWishSchema, async (desk, sent) => {
      const { label, line } = await pluginLine(desk, sent, run);
      if (!runSeen) throw new Refusal(409, 'cannot', 'There are no terminals here.');
      return runSeen({ projectId: sent.project, folder: desk.look.project ?? world.home, name: label, command: line });
    }),
    post('servers', ServerWishSchema, (desk, sent) => {
      if (sent.server) return writeServer(desk, sent.spot, sent.version, sent.server);
      if (sent.version === null) throw new Refusal(400, 'not-understood', 'Which version is to be removed?');
      const back = newId();
      waysBack.set(back, removeServer(desk, sent.spot, sent.version));
      if (waysBack.size > 50) waysBack.delete(waysBack.keys().next().value!);
      return { back };
    }),
    post('servers/back', ServerBackWishSchema, (_, sent) => {
      const back = waysBack.get(sent.back);
      if (!back) throw new Refusal(404, 'not-found', 'This server is not remembered any more. Its file has a copy.');
      back();
      waysBack.delete(sent.back);
    }),
    post('servers/copy', ServerCopyWishSchema, (desk, sent) => copyServer(desk, sent.spot, sent.to)),
    start('servers/ask', ServerAskWishSchema, async (desk, sent) => {
      const { server } = openServer(desk, sent.spot, sent.version);
      if (sent.spot.side === 'project' && trust?.letsLoad(sent.project!, sent.spot.agent) === false) throw new Refusal(403, 'not-agreed', 'This server came with the folder, and nobody has agreed to it yet.');
      const environment = (sent.project !== null && world.environmentOf?.(sent.project)) || world.environment;
      const heard = await askServer(server, { folder: desk.look.project ?? world.home, environment });
      world.heard?.(server, heard);
      return heard;
    }),
    start('servers/read', PasteWishSchema, (_, sent) => ({ servers: readPasted(sent.text) })),
    post('habits', HabitWishSchema, writeHabits),
    start('checkup', CheckupWishSchema, (desk, sent) => {
      // It may start the tool servers a project brings.
      if (sent.project !== null && trust?.letsLoad(sent.project, sent.agent) === false) throw new Refusal(403, 'not-agreed', 'This was not agreed to yet.');
      return checkUp(desk, sent.agent, (sent.project !== null && world.environmentOf?.(sent.project)) || world.environment);
    }),
    // Also what it brings into the project: an agent wrote that.
    start('cloud', CloudWishSchema, (desk, sent) => inCloud(desk, sent, (sent.project !== null && world.environmentOf?.(sent.project)) || world.environment)),
    get('rules', (desk, { query }) => listOwnRules(desk, query.get('agent') ?? '')),
    post('rules', OwnRuleWishSchema, (desk, sent) => {
      changeOwnRules(desk, sent);
      return listOwnRules(desk, sent.agent);
    }),
    post('hooks', HookWishSchema, writeHook),
    post('hooks/turn', HookTurnWishSchema, turnHook),
    post('hooks/drop', HookDropWishSchema, (desk, sent) => dropHook(desk, sent.id)),
    start('hooks/try', HookTryWishSchema, (desk, sent, { gone }) => {
      const { side, agent } = whoseHook(desk, sent);
      if (side === 'project' && trust?.letsLoad(sent.project!, agent) === false) throw new Refusal(403, 'not-agreed', 'This hook came with the folder, and nobody has agreed to it yet.');
      return tryHook(desk, sent, (sent.project !== null && world.environmentOf?.(sent.project)) || world.environment, gone);
    }),
    post('commands', QuickCommandWishSchema, (desk, sent) => writeCommand(desk, sent.was, sent.command)),
    post('prompts', QuickPromptWishSchema, (desk, sent) => writePrompt(desk, sent.was, sent.prompt)),
    get('copies', (desk) =>
      copies.list().flatMap(({ id, path, why, what, at }): CopyLine[] => {
        const project = projectOf(desk.look, path);
        return project === undefined ? [] : [{ id, path, why, what, at, project }];
      }),
    ),
    get('copies/:id', (desk, { params }) => differsOf(desk, noteOf(desk, params.id))),
    post('copies/:id/back', CopyBackWishSchema, (desk, _, { params }) => copies.putBack(noteOf(desk, params.id))),
  ];
}
