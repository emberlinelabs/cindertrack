import { z } from 'zod';

import { SkillIdSchema, type SkillId } from '../../protocol/goals.ts';
import { AgentCommandsSchema, AgentsSchema, HouseSchema, PlanSchema, SettingsSchema, type AgentCommand, type Agents, type Plan } from '../../protocol/services.ts';
import { payerIn, plansIn } from '../list/plans.ts';
import { useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { wayBeside } from '../live/machines.ts';
import { t, type WordKey } from '../words/words.ts';
import { toCore } from '../live/key.ts';

/** With what went wrong, for who cannot go on without them. */
export const useAgentsAsked = (projectId: string) => useAnswer(AgentsSchema, `/api/agents?${new URLSearchParams(projectId ? { project: projectId } : {})}`);
/** Undefined while nobody knows. */
export const useAgents = (projectId: string): Agents | undefined => useAgentsAsked(projectId).value ?? undefined;
export const lookAgain = (id: string | undefined, beside: string): Promise<unknown> => ask(AgentsSchema, wayBeside(beside, '/api/agents/look-again'), { method: 'POST', body: { ...(id && { id }) } });
/** Somebody opens the choice of agents: one that came or went meanwhile is noticed then. Without an answer the choice is as it was. */
export const glance = (beside: string): void => void ask(z.unknown(), wayBeside(beside, '/api/agents/glance'), { method: 'POST' }).catch(() => {});
export type Meter = Plan['agents'][number]['meters'][number];
const noMeters: Meter[] = [];
/** `payer`: the agent, or one of several accounts with it (`payerOf`). `beside`: a chat or project of the computer it is on. */
export function useMeters(payer: string, beside: string): Meter[] {
  const plan = useAnswer(PlanSchema, wayBeside(beside, '/api/plan')).value;
  return plansIn(plan).find((one) => payerIn(one) === payer)?.meters ?? noMeters;
}
/** Until when a limit of the plan holds this chat. Null: nobody knows; undefined: none does. */
export const useHeldUntil = (chatId: string): number | null | undefined =>
  plansIn(useAnswer(PlanSchema, wayBeside(chatId, '/api/plan')).value).flatMap(({ held }) => held).find((one) => one.chatId === chatId)?.until;
export const useHome = (): string | undefined => useAnswer(HouseSchema, '/api/house').value?.computer.home;
/** Whether what an agent thinks is shown, folded, or not at all. */
export const useShowsThoughts = (): boolean => useAnswer(SettingsSchema, '/api/settings').value?.values.thoughts ?? true;
export const useSendWith = (): 'enter' | 'mod-enter' => useAnswer(SettingsSchema, '/api/settings').value?.values.sendWith ?? 'enter';

/** From so many tokens on it is worth folding a chat. */
export const useFoldFrom = (): number => useAnswer(SettingsSchema, '/api/settings').value?.values.foldFrom ?? 200_000;

export interface CommandOf {
  name: string;
  note: string;
  hint: string | null;
  /** What goes into the message for it, where that is not "/" and the name. */
  sent?: string | undefined;
  from: 'agent' | 'ours';
  whose?: AgentCommand['whose'];
}
const ours: Record<SkillId, WordKey> = {
  lean: 'box.skills.lean', 'try-it': 'box.skills.tryIt', 'read-again': 'box.skills.readAgain', land: 'box.skills.land', explain: 'box.skills.explain',
};
/** Those of the agent, then our skills that are on in this project. Undefined while nobody knows. */
export function useCommands(adapter: string, projectId: string, isWanted: boolean): CommandOf[] | undefined {
  const query = new URLSearchParams(projectId ? { project: projectId } : {});
  // Asking for commands starts the agent's program. Until somebody types a "/" this looks at the house, which is known already.
  const theirs = useAnswer(isWanted ? AgentCommandsSchema : HouseSchema, isWanted ? `/api/agents/${encodeURIComponent(adapter)}/commands?${query}` : '/api/house');
  const settings = useAnswer(SettingsSchema, `/api/settings?${query}`).value;
  // An agent that is slow or signed out does not keep ours away.
  if (!isWanted || (!theirs.value && !theirs.error)) return undefined;
  const skills = SkillIdSchema.options.filter((id) => settings?.values.skills[id]);
  return [
    ...((theirs.value as z.infer<typeof AgentCommandsSchema> | null)?.commands ?? []).map((one) => ({ ...one, note: one.note ?? '', from: 'agent' as const })),
    ...skills.map((name) => ({ name, note: t(ours[name]), hint: null, from: 'ours' as const })),
  ];
}

const NamesSchema = z.object({ hits: z.array(z.object({ path: z.string(), kind: z.enum(['file', 'folder']) })) });
export async function findNames(projectId: string, chatId: string | null, wanted: string): Promise<z.infer<typeof NamesSchema>['hits']> {
  const query = new URLSearchParams({ find: wanted, ...(chatId && { chat: chatId }) });
  return (await ask(NamesSchema, `/api/projects/${encodeURIComponent(projectId)}/files/names?${query}`)).hits;
}

const IssueSchema = z.object({ number: z.number(), title: z.string() });
const IssuesSchema = z.object({ issues: z.array(IssueSchema).default([]), issue: IssueSchema.optional() });
/** The one with this number, or those with this word. */
export async function findIssues(projectId: string, asked: string): Promise<z.infer<typeof IssueSchema>[]> {
  const { issues, issue } = await ask(IssuesSchema, `/api/projects/${encodeURIComponent(projectId)}/git/issue?${new URLSearchParams({ asked })}`);
  return issue ? [issue] : issues.slice(0, 8);
}

const usual = { vimKeys: false, suggestNext: false };
export const useBoxWays = (): typeof usual => useAnswer(SettingsSchema, '/api/settings').value?.values ?? usual;
