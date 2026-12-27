import { FileText, Sparkles, Unplug, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { z } from 'zod';
import { HelperLineSchema, ServersSchema, SkillLineSchema, TextLineSchema } from '../../../protocol/agent-files.ts';
import { nameOf, useDesk, useOneAgents, useShort } from './ask.ts';
import { hrefOf, plain } from './shared.tsx';

export interface FoundThing {
  key: string;
  href: string;
  name: string;
  under: string;
  lead: ReactNode;
}
const most = 12;

/** Skills, servers, helpers and instructions by their own names, for the search of the settings. Asked for only once something is looked for. */
export function FoundThings({ wanted, children }: { wanted: string; children: (found: FoundThing[]) => ReactNode }) {
  const skills = useDesk('skills', z.array(SkillLineSchema)).value ?? [];
  const servers = useDesk('servers', ServersSchema).value?.servers ?? [];
  const helpers = useDesk('helpers', z.array(HelperLineSchema)).value ?? [];
  const files = useDesk('instructions', z.array(TextLineSchema)).value ?? [];
  const agents = useOneAgents() ?? [];
  const short = useShort();
  const isHere = (id: string) => agents.some((agent) => agent.id === id);
  const found: FoundThing[] = [
    ...skills.map(({ name, about, at }) => ({ key: `skill ${at[0]!.path}`, href: hrefOf('skills', at[0]!.path), name, under: about, lead: <Sparkles /> })),
    ...[...Map.groupBy(servers.filter(({ agent }) => isHere(agent)), ({ name }) => name)].map(([name, [first]]) => ({ key: `server ${name}`, href: hrefOf('servers', name), name, under: first!.line, lead: <Unplug /> })),
    ...helpers.filter(({ agent }) => isHere(agent)).map(({ path, name, about }) => ({ key: path, href: hrefOf('helpers', path), name, under: about, lead: <Users /> })),
    ...files.filter(({ there }) => there).map(({ path }) => ({ key: path, href: hrefOf('instructions', path), name: nameOf(path), under: short(path), lead: <FileText /> })),
  ];
  // By name first: a word stands in many descriptions.
  const [named, told] = [found.filter(({ name }) => plain(name).includes(wanted)), found.filter(({ name, under }) => !plain(name).includes(wanted) && plain(under).includes(wanted))];
  return children([...named, ...told].slice(0, most));
}
