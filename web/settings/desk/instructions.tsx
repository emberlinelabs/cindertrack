import { FilePlus, Trash2 } from 'lucide-react';
import { z } from 'zod';
import { MadeSchema, TextLineSchema, type SideName, type TextLine } from '../../../protocol/agent-files.ts';
import { go } from '../../frame/place.ts';
import { Button } from '../../parts/button.tsx';
import { Logo } from '../../parts/logo.tsx';
import { Notice } from '../../parts/notice.tsx';
import { t } from '../../words/words.ts';
import { Line, Part } from '../pieces.tsx';
import { nameOf, sideName, useDesk, useOneAgents, useProjectHere, useShort, type OneAgent } from './ask.ts';
import { hrefOf, Inner, Loaded, open, Outer, pageOf, SeenTable, tellGone, ToAgent, useDeskAct } from './shared.tsx';
import { TextEdit } from './text-edit.tsx';

const labelsOf = (ids: string[], agents: OneAgent[]) => agents.filter(({ id }) => ids.includes(id)).map(({ label }) => label).join(', ');
/** One for agents the person does not have is only shown when it is really there. */
const isOurs = (line: TextLine, agents: OneAgent[]) => line.there || line.agents.some((id) => agents.some((one) => one.id === id));

export function Instructions({ at }: { at?: string }) {
  const files = useDesk('instructions', z.array(TextLineSchema));
  const agents = useOneAgents();
  if (at) return <Loaded answer={files}>{(all) => <OneFile key={at} path={at} line={all.find(({ path }) => path === at)} all={all} agents={agents ?? []} />}</Loaded>;
  return (
    <Outer name={t('desk.instructions.name')} note={t('desk.instructions.note')}>
      <Loaded answer={files}>{(all) => (agents ? <AllFiles files={all.filter((line) => isOurs(line, agents))} agents={agents} /> : <p className="desk-empty" role="status">{t('desk.looking')}</p>)}</Loaded>
    </Outer>
  );
}

function AllFiles({ files, agents }: { files: TextLine[]; agents: OneAgent[] }) {
  const project = useProjectHere();
  const short = useShort();
  const sides: SideName[] = project ? ['project', 'person'] : ['person'];
  return sides.map((side) => {
    const here = files.filter((line) => line.side === side);
    const [there, missing] = [here.filter((line) => line.there), here.filter((line) => !line.there)];
    return (
      <Part key={side} name={side === 'project' ? t('desk.instructions.ofProject', { project: project!.name }) : t('desk.instructions.ofPerson')} none={here.length === 0 && t('desk.instructions.none')}>
        {there.length > 0 && (
          <SeenTable
            name={t('desk.instructions.file')} agents={agents} tokensNote={t('desk.tokens')} find={t('desk.instructions.find')}
            rows={there.map((line) => ({
              key: line.path, name: nameOf(line.path), also: line.path, href: hrefOf('instructions', line.path), has: new Map(line.agents.map((id) => [id, 'on'])),
              under: <><code>{short(line.path)}</code>{line.link && <span>{t('desk.linkTo', { path: short(line.link) })}</span>}{line.version === null && <span>{t('desk.instructions.closed')}</span>}</>,
              tokens: line.version === null ? null : Math.round(line.bytes / 4),
            }))}
          />
        )}
        {missing.map((line) => (
          <Line key={line.path} lead={<Logo of={agents.find(({ id }) => line.agents.includes(id))?.id ?? line.agents[0]!} />} name={t('desk.instructions.missing', { agents: labelsOf(line.agents, agents) })} note={<code>{short(line.path)}</code>}>
            <Button icon={FilePlus} label={t('desk.write')} onPress={() => open('instructions', line.path)} />
          </Line>
        ))}
      </Part>
    );
  });
}

function OneFile({ path, line, all, agents }: { path: string; line: TextLine | undefined; all: TextLine[]; agents: OneAgent[] }) {
  const project = useProjectHere();
  const short = useShort();
  const { project: projectId, act, trouble } = useDeskAct();
  const readers = line ? labelsOf(line.agents, agents) : '';
  /** Its own file would be written there: only where there is none. */
  const isFree = (agent: OneAgent, side: SideName) => Boolean(agent[side]?.instructions) && all.some((one) => !one.there && one.side === side && one.agents.includes(agent.id));

  async function remove(): Promise<void> {
    const gone = await act(z.object({ copy: z.string() }), 'remove', { path, version: line!.version });
    if (!gone) return;
    tellGone(z.unknown(), nameOf(path), `copies/${gone.copy}/back`, { project: projectId });
    go({ view: 'settings', page: 'instructions' }, { replace: true });
  }
  async function copy(agent: OneAgent, side: SideName): Promise<void> {
    const made = await act(MadeSchema, 'copy', { kind: 'instructions', path, to: { agent: agent.id, side } });
    if (made) go({ view: 'settings', page: pageOf('instructions', made.path) });
  }
  return (
    <Inner
      page="instructions" back={t('desk.instructions.name')} name={nameOf(path)}
      note={<>{line && <span>{sideName(line.side, project?.name)}</span>}<span>{readers ? t('desk.instructions.readBy', { agents: readers }) : t('desk.instructions.readByNone')}</span></>}
    >
      {line?.link && <Notice level="info">{t('desk.instructions.isLink', { path: short(line.link) })}</Notice>}
      <Part
        name={t('desk.words')}
        aside={line?.there && <><ToAgent label={t('desk.copyTo')} agents={agents} takes={isFree} onChoose={copy} /><Button kind="bare" icon={Trash2} hint={t(line.link ? 'desk.dropLink' : 'desk.remove')} onPress={remove} /></>}
      >
        <TextEdit path={path} mayBeNew />
      </Part>
      {trouble}
    </Inner>
  );
}
