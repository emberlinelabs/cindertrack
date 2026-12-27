import { ChevronRight, MoreHorizontal, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod';
import { HeardSchema, ServerCopiedSchema, ServersSchema, type Heard, type ServerLine, type SideName, type Trouble } from '../../../protocol/agent-files.ts';
import { ProjectServersSchema } from '../../../protocol/more-settings.ts';
import { visible } from '../../../protocol/visible.ts';
import { useKept } from '../../frame/kept.ts';
import { go } from '../../frame/place.ts';
import { tell } from '../../list/way-back.ts';
import { putAnswer, useAnswer } from '../../live/answers.ts';
import { ask } from '../../live/ask.ts';
import { Button } from '../../parts/button.tsx';
import { Code } from '../../parts/code.tsx';
import { Fold } from '../../parts/fold.tsx';
import { Logo } from '../../parts/logo.tsx';
import { Menu } from '../../parts/menu.tsx';
import { Notice } from '../../parts/notice.tsx';
import { Row } from '../../parts/row.tsx';
import { Switch } from '../../parts/switch.tsx';
import { number, said, t } from '../../words/words.ts';
import { Line, Part, useScope } from '../pieces.tsx';
import { nameOf, sideName, tellDesk, useDesk, useOneAgents, useProjectHere, useShort, whyOf, type OneAgent } from './ask.ts';
import { draftOf, serverOf } from './server-draft.ts';
import { NewServer, ServerFields } from './server-form.tsx';
import { EachAgent, FindField, hrefOf, Inner, Loaded, Missing, open, Outer, plain, SeenTable, StillLooking, tellGone, ToAgent, useDeskAct } from './shared.tsx';

/** A server with what our own chats of the project make of it. */
interface SeenServer extends ServerLine {
  /** Our chats of this project can do without it, and no file of the agent changes. */
  ours: boolean;
  /** Off in the agent's own files. */
  offThere: boolean;
  /** Tokens its tools cost a chat; null: it was never asked, or is another one since. */
  cost: number | null;
}
const wayToOurs = (project: string | null) => `/api/settings/servers${project === null ? '' : `?project=${encodeURIComponent(project)}`}`;

function useServers() {
  const [project] = useScope();
  const answer = useDesk('servers', ServersSchema);
  const ours = useAnswer(ProjectServersSchema, wayToOurs(project)).value;
  const { value } = answer;
  const servers = value?.servers.map((line): SeenServer => {
    const agent = ours?.agents.find(({ id }) => id === line.agent);
    const mine = agent?.servers.find((one) => one.name === line.name && one.side === line.side && one.place === line.place);
    const isOurs = project !== null && agent?.can === true;
    return { ...line, ours: isOurs, offThere: !line.on, on: line.on && !(isOurs && mine?.on === false), cost: mine?.version === line.version ? (mine.cost?.tokens ?? null) : null };
  });
  return { ...answer, value: value && servers ? { servers, troubles: value.troubles } : null };
}

const keyOf = ({ agent, side, place, name }: ServerLine) => `${agent} ${side} ${place} ${name}`;
const spotOf = ({ agent, side, place, name }: ServerLine) => ({ agent, side, place, name });
/** Two entries that start the same thing in the same way. */
const sameAs = ({ server }: ServerLine) => JSON.stringify(Object.entries(server).sort(([a], [b]) => a.localeCompare(b)));

/** What servers have said of themselves since the page was opened, by what starts them. The core keeps only what they cost. */
const useHeard = () => useKept<Record<string, Heard>>('servers heard', {});

export function Servers({ at }: { at?: string }) {
  const servers = useServers();
  const agents = useOneAgents();
  if (at === 'new') return <Inner page="servers" back={t('desk.servers.name')} name={t('desk.servers.make')}>{agents && <NewServer agents={agents} taken={servers.value?.servers.map(({ name }) => name) ?? []} />}</Inner>;
  if (at) {
    return (
      <Loaded answer={servers}>
        {(all) => {
          const lines = all.servers.filter(({ name, agent }) => name === at && (!agents || agents.some(({ id }) => id === agent)));
          return lines.length > 0 ? <OneServer key={at} name={at} lines={lines} agents={agents ?? []} /> : <Missing page="servers" back={t('desk.servers.name')} name={at} />;
        }}
      </Loaded>
    );
  }
  return (
    <Outer name={t('desk.servers.name')} note={t('desk.servers.note')} make={<Button icon={Plus} label={t('desk.add')} onPress={() => open('servers', 'new')} />}>
      <Loaded answer={servers}>
        {({ servers: all, troubles }) => (agents ? <AllServers all={all} troubles={troubles} agents={agents} /> : <p className="desk-empty" role="status">{t('desk.looking')}</p>)}
      </Loaded>
    </Outer>
  );
}

function AllServers({ all, troubles, agents }: { all: SeenServer[]; troubles: Trouble[]; agents: OneAgent[] }) {
  const [of, choose] = useKept<string | null>('servers of', null);
  const short = useShort();
  const lines = all.filter((line) => agents.some(({ id }) => id === line.agent));
  const names = [...new Set(lines.map(({ name }) => name))].sort((a, b) => a.localeCompare(b));
  const agent = agents.find(({ id }) => id === of);
  const costs = (some: SeenServer[]) => some.map(({ cost }) => cost).filter((cost) => cost !== null);
  return (
    <>
      {troubles.filter((one) => agents.some(({ id }) => id === one.agent)).map(({ file, line, text }) => (
        <Notice key={file} level="trouble" name={line === null ? t('desk.servers.closed', { file: nameOf(file) }) : t('desk.servers.broken', { file: nameOf(file), line })}>
          {line === null ? text : t('desk.servers.brokenNote', { path: short(file) })}
        </Notice>
      ))}
      <Part name={t('desk.gets')} note={t('desk.servers.costNote')}>
        <EachAgent agents={agents} of={of}>{({ id, label }) => {
          const mine = lines.filter((line) => line.agent === id);
          const on = mine.filter((line) => line.on);
          const known = costs(on);
          return (
            <Row
              key={id} lead={<Logo of={id} />} name={label} on={id === of} onPress={() => choose(id === of ? null : id)}
              under={<span>{mine.length === 0 ? t(troubles.some((one) => one.agent === id) ? 'desk.servers.unknown' : 'desk.nothing') : t('desk.servers.count', { count: on.length })}{mine.length > on.length && t('desk.off', { count: mine.length - on.length })}</span>}
              end={known.length > 0 && <output>{t(known.length < on.length ? 'desk.servers.costPart' : 'desk.servers.cost', { tokens: known.reduce((sum, cost) => sum + cost, 0), known: known.length })}</output>}
            />
          );
        }}</EachAgent>
        <StillLooking />
      </Part>
      {agent ? <OfAgent key={agent.id} agent={agent} lines={lines.filter((line) => line.agent === agent.id)} onAll={() => choose(null)} /> : (
        <Part name={names.length === 0 ? t('desk.servers.name') : t('desk.servers.all', { count: names.length })}>
          {names.length === 0 ? <p className="desk-empty">{t('desk.servers.none')}</p> : (
            <SeenTable
              name={t('desk.servers.one')} agents={agents} tokensNote={t('desk.tokens')} find={t('desk.servers.find')}
              rows={names.map((name) => {
                const same = lines.filter((line) => line.name === name);
                const has = new Map<string, 'on' | 'off'>();
                for (const line of same) if (has.get(line.agent) !== 'on') has.set(line.agent, line.on ? 'on' : 'off');
                const isOne = new Set(same.map(sameAs)).size === 1;
                return {
                  key: name, name, has, also: same.map(({ line }) => line).join(' '), href: hrefOf('servers', name), tokens: costs(same)[0] ?? null,
                  under: <><code dir="ltr">{visible(same[0]!.line)}</code>{!isOne && <span>{t('desk.servers.differ')}</span>}</>,
                };
              })}
            />
          )}
        </Part>
      )}
    </>
  );
}

/** In a project our own chats do without it, where the agent lets us; else the agent's own switch is turned, which counts for all it does. */
function ServerSwitch({ line, label }: { line: SeenServer; label: string }) {
  const project = useProjectHere();
  const { act, fail, trouble } = useDeskAct();
  const isOurs = line.ours && !line.offThere;
  const hints = [project && sideName(line.side, project.name), !isOurs && line.onlyHere && line.canSwitch && t('desk.servers.onlyHere')].filter(Boolean).join('. ');
  const why = isOurs || line.canSwitch ? undefined : t(line.offThere ? 'desk.servers.offThere' : line.onlyHere ? 'desk.servers.onlyInProject' : 'desk.servers.noSwitch');
  async function turn(on: boolean): Promise<void> {
    fail(null);
    if (!isOurs) return void (await act(z.unknown(), 'turn', { kind: 'server', spot: spotOf(line), on }));
    try {
      putAnswer(wayToOurs(project!.id), await ask(ProjectServersSchema, '/api/settings/servers', { method: 'POST', body: { project: project!.id, agent: line.agent, name: line.name, on } }));
    } catch (error) {
      fail(whyOf(error));
    }
  }
  return (
    <>
      <Switch label={label} hint={hints || undefined} on={line.on} off={why} onChange={(on) => void turn(on)} />
      {trouble}
    </>
  );
}

const OurChats = ({ lines }: { lines: SeenServer[] }) => (lines.some(({ ours }) => ours) ? <p className="leaf-sum">{t('desk.servers.ourChats')}</p> : null);

function OfAgent({ agent, lines, onAll }: { agent: OneAgent; lines: SeenServer[]; onAll: () => void }) {
  const [typed, setTyped] = useState('');
  const shown = lines.filter(({ name, line }) => plain(`${name} ${line}`).includes(plain(typed.trim())));
  return (
    <Part name={t('desk.servers.of', { agent: agent.label })} aside={<Button kind="bare" label={t('desk.seeAll')} onPress={onAll} />}>
      {lines.length > 10 && <FindField label={t('desk.servers.find')} value={typed} onChange={setTyped} />}
      {lines.length === 0 && <p className="desk-empty">{t('desk.servers.noneOf', { agent: agent.label })}</p>}
      {shown.map((line) => (
        <div key={keyOf(line)} className="desk-switch">{line.cost !== null && <output>{number(line.cost)}</output>}<ServerSwitch line={line} label={line.name} /><Button kind="bare" icon={ChevronRight} hint={t('desk.open', { name: line.name })} onPress={() => open('servers', line.name)} /></div>
      ))}
      <OurChats lines={lines} />
    </Part>
  );
}

function OneServer({ name, lines, agents }: { name: string; lines: SeenServer[]; agents: OneAgent[] }) {
  const project = useProjectHere();
  const { project: projectId, act, trouble } = useDeskAct();
  const [copied, setCopied] = useState<z.infer<typeof ServerCopiedSchema> | null>(null);
  const labelOf = (id: string) => agents.find((agent) => agent.id === id)?.label ?? id;
  const groups = [...Map.groupBy(lines, sameAs).values()];
  const without = agents.filter(({ id }) => !lines.some(({ agent }) => agent === id));

  async function remove(line: ServerLine): Promise<void> {
    const gone = await act(z.object({ back: z.string() }), 'servers', { spot: spotOf(line), version: line.version, server: null });
    if (!gone) return;
    tellGone(z.unknown(), t('desk.servers.ofAgent', { name, agent: labelOf(line.agent) }), 'servers/back', { project: projectId, back: gone.back });
    if (lines.length === 1) go({ view: 'settings', page: 'servers' }, { replace: true });
  }
  async function copy(agent: OneAgent, side: SideName): Promise<void> {
    const made = await act(ServerCopiedSchema, 'servers/copy', { spot: spotOf(lines[0]!), to: { agent: agent.id, side } });
    if (made && (made.shares || made.left.length > 0)) setCopied(made);
  }
  return (
    <Inner page="servers" back={t('desk.servers.name')} name={name}>
      {trouble}
      {copied && (
        <Notice level="info" onClose={() => setCopied(null)}>
          {copied.shares && t('desk.servers.shares')} {copied.left.length > 0 && t('desk.servers.left', { agent: labelOf(copied.agent), fields: copied.left.join(', ') })}
        </Notice>
      )}
      <Part name={t('desk.whoHas')} aside={<ToAgent label={t('desk.copyTo')} agents={agents} takes={(agent, side) => (agent[side]?.servers.length ?? 0) > 0 && !lines.some((line) => line.agent === agent.id && line.side === side)} onChoose={copy} />}>
        {lines.map((line) => (
          <div key={keyOf(line)} className="desk-switch">
            <Logo of={line.agent} />
            <ServerSwitch line={line} label={labelOf(line.agent)} />
            <Menu button={<Button kind="bare" icon={MoreHorizontal} hint={t('desk.more', { name: labelOf(line.agent) })} />} items={[{ label: t('desk.servers.remove', { agent: labelOf(line.agent) }), icon: Trash2, danger: true, onPress: () => void remove(line) }]} />
          </div>
        ))}
        <OurChats lines={lines} />
        {without.length > 0 && <p className="leaf-sum">{t('desk.hasNot', { agents: without.map(({ label }) => label).join(', ') })}</p>}
      </Part>
      {project === null && lines.some(({ canSwitch }) => !canSwitch) && <p className="desk-empty">{t('desk.servers.chooseProject')}</p>}
      {groups.map((same) => <OneWay key={keyOf(same[0]!)} same={same} agents={agents} isOnly={groups.length === 1} />)}
    </Inner>
  );
}

/** One way to start it, and all agents that start it so: they are changed together. */
function OneWay({ same, agents, isOnly }: { same: ServerLine[]; agents: OneAgent[]; isOnly: boolean }) {
  const [line] = same as [ServerLine];
  const short = useShort();
  const { project, fail, trouble } = useDeskAct();
  const [draft, setDraft] = useState<ReturnType<typeof draftOf> | null>(null);
  const [isChecked, setChecked] = useState(false);
  const labels = same.map(({ agent }) => agents.find(({ id }) => id === agent)?.label ?? agent).join(', ');
  const forms = same.flatMap(({ agent, side, place }) => agents.find(({ id }) => id === agent)?.[side]?.servers[place] ?? []);
  const { env, headers, folder } = line.server;
  const variables = Object.entries(env ?? headers ?? {});

  async function change(): Promise<void> {
    setChecked(true);
    const wish = serverOf(draft!);
    if ('wrong' in wish) return;
    fail(null);
    const failed: string[] = [];
    for (const one of same) {
      try {
        await tellDesk(z.unknown(), 'servers', { project, spot: spotOf(one), version: one.version, server: wish.server });
      } catch (error) {
        failed.push(`${agents.find(({ id }) => id === one.agent)?.label ?? one.agent}: ${whyOf(error)}`);
      }
    }
    if (failed.length > 0) return fail(failed.join(' '));
    setDraft(null);
    tell(() => t('desk.servers.changed', { name: line.name }));
  }
  return (
    <Part name={isOnly ? t('desk.servers.how') : t('desk.servers.howOf', { agents: labels })} aside={!draft && <Button label={t('desk.servers.change')} onPress={() => { setChecked(false); setDraft(draftOf(line.name, line.server)); }} />}>
      {draft ? (
        <div className="desk-form">
          <ServerFields draft={draft} onChange={setDraft} isChecked={isChecked} streams={(['sse', 'ws'] as const).filter((one) => forms.every(({ streams }) => streams.includes(one)))} folder={forms.every((form) => form.folder)} />
          <small>{t('desk.servers.dots')}</small>
          {trouble}
          <div className="leaf-acts">
            <Button kind="main" label={same.length > 1 ? t('desk.servers.saveFor', { agents: labels }) : t('desk.edit.save')} onPress={change} />
            <Button kind="bare" label={t('desk.cancel')} onPress={() => { setDraft(null); fail(null); }} />
          </div>
        </div>
      ) : (
        <>
          <Code text={line.line} />
          {variables.map(([name, value]) => <Line key={name} name={<code>{name}</code>}><bdi className="leaf-path"><code>{value || t('desk.servers.empty')}</code></bdi></Line>)}
          {folder && <Line name={t('desk.servers.folder')}><bdi className="leaf-path"><code>{short(folder)}</code></bdi></Line>}
          {line.more.length > 0 && <p className="leaf-sum">{t('desk.servers.kept', { fields: line.more.join(', ') })}</p>}
          <AskServer line={line} />
        </>
      )}
    </Part>
  );
}

/** Starts it once, with the command that stands above, and says what it has. */
function AskServer({ line }: { line: ServerLine }) {
  const [all, keep] = useHeard();
  const [isOpen, setOpen] = useState(false);
  const [isAsking, setAsking] = useState(false);
  const { act, trouble } = useDeskAct();
  const heard = all[sameAs(line)];
  async function askIt(): Promise<void> {
    setAsking(true);
    const said = await act(HeardSchema, 'servers/ask', { spot: spotOf(line), version: line.version });
    setAsking(false);
    if (said) keep({ ...all, [sameAs(line)]: said });
  }
  return (
    <>
      <div className="leaf-acts">
        <Button label={t(heard ? 'desk.servers.askAgain' : 'desk.servers.ask')} busy={isAsking && t('desk.servers.asking')} onPress={askIt} />
        <small>{t(line.server.command === undefined ? 'desk.servers.askNoteAddress' : 'desk.servers.askNote')}</small>
      </div>
      {trouble}
      {heard && !heard.ok && <Notice level={heard.needsSignIn ? 'info' : 'trouble'}>{heard.needsSignIn ? t('desk.servers.signIn') : t('desk.servers.failed', { why: said(heard.text ?? '') })}</Notice>}
      {heard?.ok && (
        <Fold name={t('desk.servers.tools', { count: heard.tools.length })} sum={t('desk.servers.cost', { tokens: heard.tokens })} open={isOpen} onOpen={setOpen}>
          <ul className="tools-of">
            {heard.tools.map(({ name, about, tokens }) => <li key={name}><code>{name}</code><output>{number(tokens)}</output>{about && <small><bdi>{about}</bdi></small>}</li>)}
          </ul>
        </Fold>
      )}
    </>
  );
}
