import type { Abilities } from '../../adapters/contract.ts';
import { machineOf } from '../../protocol/machines.ts';
import type { Action } from '../../protocol/wire.ts';
import { refuse } from '../chats/refuse.ts';
import { notThisWay } from './door.ts';

/** What works on folders of this computer. */
function needsFolder(action: Action): boolean {
  switch (action.type) {
    case 'chat-begin': return action.ownFolder || action.goal === true || action.folder !== undefined || action.from !== undefined || (action.folders ?? []).length > 0;
    case 'send': return action.goal === true || action.again !== undefined;
    case 'branch': return action.ownFolder === true;
    case 'folders': return action.folders.length > 0;
    case 'go-back': return action.files === true;
    case 'terminal': return action.on;
    case 'take-over': case 'move': case 'files-back': case 'workflow': return true;
    default: return false;
  }
}

/** An agent of a project over there has to be able to do without its own tools: they would work on this computer. */
export function insistOnHands(abilities: Abilities, { label, machine }: { label: string; machine: string }): void {
  if (!abilities.handsOff) refuse('cannot', `It is not certain that ${label} leaves the files of this computer alone, so it does not work on ${machine} over ssh yet. Choose another agent.`);
}

/** Asked before anything a person wants done to a chat. What a project on a computer that is reached over ssh alone does not have yet is refused by name, before a folder of this one is taken for it. */
export function gateOn({ projectOf, nameOf, abilitiesOf, labelOf }: { projectOf(chatId: string): string | null; nameOf(machine: string): string; abilitiesOf(adapter: string): Promise<Abilities>; labelOf(adapter: string): Promise<string> }) {
  return async function gate(action: Action): Promise<void> {
    if (!('chatId' in action)) return;
    const its = [action.chatId, ...('projectId' in action ? [action.projectId] : [projectOf(action.chatId) ?? action.chatId]), ...('newChatId' in action ? [action.newChatId] : [])].map(machineOf);
    const machine = its.find((one) => one !== null);
    if (!machine) return;
    if (action.type === 'move' || needsFolder(action)) refuse('cannot', notThisWay(nameOf(machine)).message);
    if (its.some((one) => one !== machine)) refuse('bad-id', 'A chat lies on the computer of its project.');
    if ('options' in action && action.options?.permission === 'fenced') refuse('cannot', `The fence is built on this computer and holds nothing on ${nameOf(machine)}. Choose another permission.`);
    if ('adapter' in action && action.adapter) insistOnHands(await abilitiesOf(action.adapter), { label: await labelOf(action.adapter), machine: nameOf(machine) });
  };
}
