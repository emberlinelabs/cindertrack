import { machineOf, MachinesSchema, type Machine } from '../../protocol/machines.ts';
import { useAnswer } from './answers.ts';
import type { LineState } from './connection.ts';
import { useChat, useLineState } from './use-store.ts';

const nobody: Machine[] = [];
export const useMachines = (): Machine[] => useAnswer(MachinesSchema, '/api/machines').value?.machines ?? nobody;

/** The other machine a project, chat or goal lives on; null for this one, and until the list of them is there. */
export function useMachineOf(id: string): Machine | null {
  const machines = useMachines();
  const its = machineOf(id);
  return its === null ? null : (machines.find((one) => one.id === its) ?? null);
}

/** The machine a project or a chat of it lies on, when that is reached over ssh alone: its files are there, its chats and agents here. Null: it is not so. */
export function useOverSsh(id: string): Machine | null {
  const machine = useMachineOf(id);
  return machine?.way === 'ssh' ? machine : null;
}

/** Whether this chat has a workflow the person can change: a subagent goes by that of its parent, and over ssh there are no goals. */
export function useHasWorkflow(chatId: string): boolean {
  const chat = useChat(chatId);
  return useOverSsh(chatId) === null && chat?.parentChatId === null;
}

/** The machine on which the agents of a project run. Null: this one, also where the project lies on another that is reached over ssh alone. */
export function useAgentsAt(id: string): string | null {
  return useOverSsh(id) ? null : machineOf(id);
}

/** The line as far as the thing with this id is concerned: away also while its own machine is. A chat that works over ssh is here, and can be stopped whatever becomes of its machine. */
export function useLineTo(id: string): LineState {
  const line = useLineState();
  const machine = useMachineOf(id);
  if (line.is !== 'on' || !machine || machine.state === 'on' || machine.way === 'ssh') return line;
  return { is: 'away', since: machine.seenAt ?? 0, trying: null };
}

/** What is asked of the computer where `beside` lives, for what has no id to tell by: its plan, its folders. */
export const wayBeside = (beside: string, where: `/api/${string}`): string => wayOn(machineOf(beside), where);
export const wayOn = (machine: string | null, where: `/api/${string}`): string => (machine === null ? where : `/api/machines/${machine}${where.slice('/api'.length)}`);
