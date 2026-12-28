import { machineOf, MachinesSchema, type Machine } from '../../protocol/machines.ts';
import { useAnswer } from './answers.ts';
import type { LineState } from './connection.ts';
import { useLineState } from './use-store.ts';

const nobody: Machine[] = [];
export const useMachines = (): Machine[] => useAnswer(MachinesSchema, '/api/machines').value?.machines ?? nobody;

/** The other machine a project, chat or goal lives on; null for this one, and until the list of them is there. */
export function useMachineOf(id: string): Machine | null {
  const machines = useMachines();
  const its = machineOf(id);
  return its === null ? null : (machines.find((one) => one.id === its) ?? null);
}

/** The line as far as the thing with this id is concerned: away also while its own machine is. */
export function useLineTo(id: string): LineState {
  const line = useLineState();
  const machine = useMachineOf(id);
  if (line.is !== 'on' || !machine || machine.state === 'on') return line;
  return { is: 'away', since: machine.seenAt ?? 0, trying: null };
}

/** What is asked of the computer where `beside` lives, for what has no id to tell by: its plan, its folders. */
export const wayBeside = (beside: string, where: `/api/${string}`): string => wayOn(machineOf(beside), where);
export const wayOn = (machine: string | null, where: `/api/${string}`): string => (machine === null ? where : `/api/machines/${machine}${where.slice('/api'.length)}`);
