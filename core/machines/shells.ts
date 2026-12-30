import { WebSocket, type RawData } from 'ws';
import type { ShellLine, ShellTell } from '../../protocol/shells.ts';
import { farId, idThere, machineOf } from '../../protocol/machines.ts';
import type { SideLine } from '../ws.ts';
import type { FarMachine } from './machine.ts';

const mostFrame = 4 * 1024 * 1024;
/** More than this on its way to one side: the other side waits. */
const mostWaiting = 1024 * 1024;

/**
 * `/live/shells?machine=<id>` tells of all shells of a machine, `/live/shells?shell=<machine>~<id>` is a window on one: what `/shells` and
 * `/shells/<id>` are here. What both ends say goes through as it is; the page finds back by itself when it breaks, from the place it has read to.
 */
export function farShells(find: (id: string) => FarMachine | null): SideLine {
  return (page, query) => {
    const shell = query.get('shell');
    const machine = find(shell === null ? (query.get('machine') ?? '') : (machineOf(shell) ?? ''));
    const bye = (closeCode: number, code: string, text: string) => {
      if (page.readyState !== WebSocket.OPEN) return;
      page.send(JSON.stringify({ type: 'bye', error: { code, text } } satisfies ShellTell));
      page.close(closeCode, code);
    };
    if (!machine || (shell !== null && !/^[a-z0-9]{12}$/.test(idThere(shell)))) return bye(4404, 'not-found', 'There is no such shell.');
    if (!machine.isOn()) return bye(1012, 'machine-away', `${machine.kept.name} is out of reach.`);

    const far = machine.lineTo(shell === null ? '/shells' : `/shells/${idThere(shell)}`, mostFrame);
    const signIn = shell === null ? null : machine.signIns.window(idThere(shell));
    const early: [RawData, boolean][] = [];
    const toFar = (data: RawData, isBinary: boolean) => {
      if (far.readyState === WebSocket.CONNECTING) return void early.push([data, isBinary]);
      if (far.readyState !== WebSocket.OPEN) return;
      far.send(isBinary ? data : withToken(data.toString(), machine.kept.token!), { binary: isBinary }, () => page.resume());
      if (far.bufferedAmount > mostWaiting) page.pause();
    };
    page.on('message', toFar);
    far.on('open', () => {
      for (const one of early.splice(0)) toFar(...one);
    });
    far.on('message', (data, isBinary) => {
      if (page.readyState !== WebSocket.OPEN) return;
      const told = isBinary ? data : marked(data.toString(), machine.id);
      if (told === null) return far.terminate();
      if (isBinary) signIn?.(data as Buffer);
      page.send(told, { binary: isBinary }, () => far.resume());
      if (page.bufferedAmount > mostWaiting) far.pause();
    });
    far.on('error', () => {});
    far.on('close', (code) => {
      if (code === 4404 && shell !== null) machine.signIns.over(idThere(shell));
      bye([4400, 4404].includes(code) ? code : 1012, 'machine-away', `The line to ${machine.kept.name} has ended.`);
    });
    page.on('close', () => far.close());
  };
}

/** A page is known by its cookie here, and by our token there. */
function withToken(text: string, token: string): string {
  try {
    const word = JSON.parse(text);
    return word?.type === 'join' ? JSON.stringify({ ...word, token }) : text;
  } catch {
    return text;
  }
}

/** With our ids in a list of shells. Null: nonsense. */
function marked(text: string, machine: string): string | null {
  try {
    const word = JSON.parse(text) as ShellTell;
    if (word.type !== 'shells') return text;
    const mark = (one: ShellLine): ShellLine => ({ ...one, id: farId(machine, one.id), projectId: one.projectId === null ? null : farId(machine, one.projectId), ...(one.chatId && { chatId: farId(machine, one.chatId) }) });
    return JSON.stringify({ ...word, shells: word.shells.map(mark) } satisfies ShellTell);
  } catch {
    return null;
  }
}
