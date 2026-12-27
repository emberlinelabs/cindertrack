import { createHmac, randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Fields, Json, ServerPlace } from '../../adapters/places.ts';
import { isFields } from '../../adapters/server-forms.ts';
import type { Server, ServerLine, ServerSpot, SideName, Trouble } from '../../protocol/agent-files.ts';
import { lineOf as asLine } from '../../protocol/shell-words.ts';
import { Refusal } from '../refusal.ts';
import { isOn, openSettings, saveSettings, turn, type Desk, type Settings } from './desk.ts';
import { changed } from './disk.ts';
import { partOf } from './places.ts';
import { hide, reveal } from './secrets.ts';
import { change, put, valueAt } from './settings-text.ts';

/** Tool servers of all agents, said in one way whatever their settings look like. No secret of theirs leaves this file but to `ask-server.ts`. */

// A plain hash of an entry would let somebody try short secrets against it.
const key = randomBytes(32);
const versionOf = (entry: unknown) => createHmac('sha256', key).update(JSON.stringify(entry)).digest('hex').slice(0, 32);

const placeOf = ({ look }: Desk, { agent, side, place }: Omit<ServerSpot, 'name'>): ServerPlace => {
  const found = partOf(look, agent, side).at.servers[place];
  if (!found) throw new Refusal(404, 'not-found', 'There is no such place for servers.');
  return found;
};

function entriesOf({ at, form }: ServerPlace, { value }: Settings): [string, Fields][] {
  const servers = valueAt(value, at);
  return Object.entries(isFields(servers) ? servers : {}).filter((entry): entry is [string, Fields] => {
    const { command, address } = isFields(entry[1]) ? form.read(entry[1]) : {};
    return command !== undefined || address !== undefined;
  });
}

/** A file that cannot be read costs only its own servers. */
export function listServers(desk: Desk): { servers: ServerLine[]; troubles: Trouble[] } {
  const servers: ServerLine[] = [];
  const troubles: Trouble[] = [];
  for (const { agent, side, at } of desk.look.parts) {
    for (const [index, place] of at.servers.entries()) {
      try {
        const settings = openSettings(desk, place);
        for (const [name, entry] of entriesOf(place, settings)) servers.push(lineOf(desk, { agent: agent.id, side, place: index, name }, place, entry));
      } catch (error) {
        const { text, more } = error instanceof Refusal ? error : new Refusal(409, 'broken-file', 'This file cannot be read.');
        const line = typeof more.line === 'number' ? more.line : null;
        if (!troubles.some((one) => one.file === place.file)) troubles.push({ agent: agent.id, side, file: place.file, line, text });
      }
    }
  }
  return { servers, troubles };
}

function lineOf(desk: Desk, spot: ServerSpot, place: ServerPlace, entry: Fields): ServerLine {
  const { form, offList } = place;
  const { shown } = hide(form.read(entry));
  return {
    ...spot,
    file: place.file,
    version: versionOf(entry),
    on: isServerOn(desk, spot.name, place, entry),
    canSwitch: Boolean(offList ?? form.off),
    onlyHere: Boolean(place.onlyHere),
    server: shown,
    line: shown.command === undefined ? shown.address! : asLine([shown.command, ...(shown.args ?? [])]),
    more: Object.keys(entry).filter((name) => !form.known.includes(name) && name !== form.off?.field),
  };
}

const isServerOn = (desk: Desk, name: string, { file, form, offList }: ServerPlace, entry: Fields) =>
  offList ? isOn(desk, { read: [offList], write: offList }, { name, path: file }) : !form.off || entry[form.off.field] !== form.off.value;

export interface OpenServer {
  place: ServerPlace;
  settings: Settings;
  entry: Fields;
  /** With its secrets. */
  server: Server;
}
export function openServer(desk: Desk, spot: ServerSpot, version?: string): OpenServer {
  const place = placeOf(desk, spot);
  const settings = openSettings(desk, place);
  const entry = entriesOf(place, settings).find(([name]) => name === spot.name)?.[1];
  if (!entry) throw version === undefined ? new Refusal(404, 'not-found', 'There is no such server.') : changed();
  if (version !== undefined && versionOf(entry) !== version) throw changed();
  return { place, settings, entry, server: place.form.read(entry) };
}

function mayWrite({ form }: ServerPlace, server: Server): void {
  const { command, address, stream, folder } = server;
  const no = (text: string) => {
    throw new Refusal(409, 'cannot', text);
  };
  if ((command === undefined) === (address === undefined)) throw new Refusal(400, 'not-understood', 'A server has either a command or an address.');
  if (stream && !form.streams.includes(stream)) no(`This agent cannot speak to an address over "${stream}".`);
  if (folder !== undefined && !form.folder) no('This agent starts servers in the folder of the chat; no other can be set.');
  if (!form.fills) {
    // What the form has no field for stays in the text, and the agent would send it as it stands.
    const written = form.write(server);
    if (/\$\{\w+\}/.test(JSON.stringify([written.args, written.env, written.headers, written.http_headers, written.url]))) no('This agent does not fill in ${NAME} from the environment there. Write the value out.');
  }
}

/** Adds a server (`version` null) or changes one. Fields we do not know stay as they are. */
export function writeServer(desk: Desk, spot: ServerSpot, version: string | null, sent: Server): { version: string } {
  if (version === null) return addServer(desk, spot, reveal(sent, null));
  const { place, settings, entry, server: old } = openServer(desk, spot, version);
  const server = reveal(sent, old);
  mayWrite(place, server);
  const before = place.form.write(old);
  const after = place.form.write(server);
  saveSettings(desk, place, settings, (text) =>
    place.form.known.reduce((next, field) => {
      if (isDeepStrictEqual(before[field], after[field])) return next;
      const other = place.form.also?.[field];
      const way = [...place.at, spot.name, other && other in entry && !(field in entry) ? other : field];
      if (after[field] === undefined) return put(place.format, next, way, undefined);
      // Rows of another kind in the same list are not ours.
      const others = Array.isArray(before[field]) && Array.isArray(entry[field]) ? (entry[field] as Json[]).filter((one) => typeof one === 'object') : [];
      return change(place.format, next, way, others.length > 0 ? [...(after[field] as Json[]), ...others] : after[field]);
    }, text),
  );
  return { version: versionNow(desk, spot) };
}

const versionNow = (desk: Desk, spot: ServerSpot) => versionOf(openServer(desk, spot).entry);

function addServer(desk: Desk, spot: ServerSpot, server: Server): { version: string } {
  const place = placeOf(desk, spot);
  if (!/^[\w-]{1,64}$/.test(spot.name) || spot.name === '__proto__') throw new Refusal(400, 'bad-name', 'A name has letters, digits, "-" and "_", 64 at most.');
  mayWrite(place, server);
  const settings = openSettings(desk, place);
  const way = [...place.at, spot.name];
  if (valueAt(settings.value, way) !== undefined) throw thereIs(spot.name);
  saveSettings(desk, place, settings, (text) => put(place.format, text, way, place.form.write(server)));
  return { version: versionNow(desk, spot) };
}

/** Gives the way back. It holds the entry with its secrets, so it never leaves the core. */
export function removeServer(desk: Desk, spot: ServerSpot, version: string): () => void {
  const { place, settings, entry } = openServer(desk, spot, version);
  const way = [...place.at, spot.name];
  saveSettings(desk, place, settings, (text) => put(place.format, text, way, undefined));
  return () => {
    const now = openSettings(desk, place);
    if (valueAt(now.value, way) !== undefined) throw thereIs(spot.name);
    saveSettings(desk, place, now, (text) => put(place.format, text, way, entry as Json));
  };
}
const thereIs = (name: string) => new Refusal(409, 'exists', `There is a server "${name}" already.`);

export function turnServer(desk: Desk, spot: ServerSpot, on: boolean): void {
  const { place, settings, entry } = openServer(desk, spot);
  const { offList, form } = place;
  if (offList) return turn(desk, { read: [offList], write: offList }, { name: spot.name, path: place.file }, on);
  if (!form.off) throw new Refusal(409, 'cannot', 'This agent has no switch for a server in its settings.');
  const { field, value } = form.off;
  if (isServerOn(desk, spot.name, place, entry) === on) return;
  saveSettings(desk, place, settings, (text) => put(place.format, text, [...place.at, spot.name, field], on ? !value : value));
}

/** `left`: fields that only the old agent knows. `shares`: a secret now stands in a file of the project, which may go into Git. */
export function copyServer(desk: Desk, spot: ServerSpot, to: { agent: string; side: SideName; name?: string }): ServerSpot & { left: string[]; shares: boolean } {
  const { place, entry, server } = openServer(desk, spot);
  const target = { agent: to.agent, side: to.side, place: 0, name: to.name ?? spot.name };
  addServer(desk, target, server);
  const left = Object.keys(entry).filter((name) => !place.form.known.includes(name) && name !== place.form.off?.field);
  return { ...target, left, shares: to.side === 'project' && hide(server).behind.size > 0 };
}
