import { ChevronRight, FileText, FlaskConical, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { z } from 'zod';
import { MadeSchema, SkillLineSchema, type SideName, type SkillLine } from '../../../protocol/agent-files.ts';
import { useKept } from '../../frame/kept.ts';
import { addressOf, go } from '../../frame/place.ts';
import { Button } from '../../parts/button.tsx';
import { Logo } from '../../parts/logo.tsx';
import { Row } from '../../parts/row.tsx';
import { Switch } from '../../parts/switch.tsx';
import { number, t } from '../../words/words.ts';
import { Line, Part } from '../pieces.tsx';
import { nameOf, sideName, useDesk, useOneAgents, useProjectHere, useShort, type OneAgent } from './ask.ts';
import { MakeForm } from './make-form.tsx';
import { EachAgent, FindField, hrefOf, Inner, Loaded, Missing, open, Outer, plain, SeenTable, StillLooking, tellGone, ToAgent, useDeskAct } from './shared.tsx';
import { TextEdit } from './text-edit.tsx';

/** What an agent makes of a skill it reads from both sides: it has it once. */
export function seenBy(skill: SkillLine): Map<string, 'on' | 'off'> {
  const seen = new Map<string, 'on' | 'off'>();
  for (const { id, on } of skill.agents) if (seen.get(id) !== 'on') seen.set(id, on ? 'on' : 'off');
  return seen;
}

export function Skills({ at }: { at?: string }) {
  const skills = useDesk('skills', z.array(SkillLineSchema));
  const agents = useOneAgents();
  if (at && at !== 'new') return <Loaded answer={skills}>{(all) => <OneSkill path={at} skill={all.find((one) => one.at.some(({ path }) => path === at))} agents={agents ?? []} />}</Loaded>;
  return (
    <Outer name={t('desk.skills.name')} note={t('desk.skills.note')}>
      <Loaded answer={skills}>{(all) => (agents ? <AllSkills skills={all} agents={agents} isNew={at === 'new'} /> : <p className="desk-empty" role="status">{t('desk.looking')}</p>)}</Loaded>
    </Outer>
  );
}

function AllSkills({ skills, agents, isNew }: { skills: SkillLine[]; agents: OneAgent[]; isNew: boolean }) {
  const [of, choose] = useKept<string | null>('skills of', null);
  const [isMaking, setMaking] = useState(isNew);
  const agent = agents.find(({ id }) => id === of);
  const adding = { onAdd: () => setMaking(true), form: isMaking && <MakeForm kind="skill" agents={agents} onLeave={() => setMaking(false)} /> };
  return (
    <>
      <Part name={t('desk.gets')} note={t('desk.perChat')}>
        <EachAgent agents={agents} of={of}>{({ id, label }) => {
          const mine = skills.map((skill) => ({ skill, how: seenBy(skill).get(id) })).filter(({ how }) => how);
          const on = mine.filter(({ how }) => how === 'on');
          const off = mine.length - on.length;
          return (
            <Row
              key={id} lead={<Logo of={id} />} name={label} on={id === of} onPress={() => choose(id === of ? null : id)}
              under={<span>{mine.length === 0 ? t('desk.nothing') : t('desk.skills.count', { count: on.length })}{off > 0 && t('desk.off', { count: off })}</span>}
              end={mine.length > 0 && <output>{number(on.reduce((sum, { skill }) => sum + skill.tokens.listed, 0))}</output>}
            />
          );
        }}</EachAgent>
        <StillLooking />
      </Part>
      {agent ? <OfAgent key={agent.id} agent={agent} skills={skills} onAll={() => choose(null)} adding={adding} /> : (
        <Part name={skills.length === 0 ? t('desk.skills.name') : t('desk.skills.all', { count: skills.length })} none={skills.length === 0 && t('desk.skills.none')} {...adding}>
          {skills.length > 0 && (
            <SeenTable
              name={t('desk.skills.one')} agents={agents} tokensNote={t('desk.tokens')} find={t('desk.skills.find')}
              rows={skills.map((skill) => ({
                key: skill.at[0]!.path, name: skill.name, under: skill.version === null ? t('desk.skills.closed') : skill.about, also: skill.about,
                href: hrefOf('skills', skill.at[0]!.path), has: seenBy(skill), tokens: skill.version === null ? null : skill.tokens.listed,
              }))}
            />
          )}
        </Part>
      )}
      <Part name={t('desk.skills.ours')}>
        <Line lead={<FlaskConical />} name={t('desk.skills.oursNote')}><a className="leaf-link" href={addressOf({ view: 'settings', page: 'work' })}>{t('settings.work.name')}</a></Line>
      </Part>
    </>
  );
}

/** What one agent gets, each with its switch. */
function OfAgent({ agent, skills, onAll, adding }: { agent: OneAgent; skills: SkillLine[]; onAll: () => void; adding: { onAdd: () => void; form: ReactNode } }) {
  const [typed, setTyped] = useState('');
  const { act, trouble } = useDeskAct();
  const mine = skills.flatMap((skill) => skill.agents.filter(({ id }) => id === agent.id).map((seen) => ({ skill, seen })));
  const shown = mine.filter(({ skill }) => plain(`${skill.name} ${skill.about}`).includes(plain(typed.trim())));
  const project = useProjectHere();
  return (
    <Part
      name={t('desk.skills.of', { agent: agent.label })} note={!agent.person.skillSwitch && mine.length > 0 && t('desk.skills.noSwitch', { agent: agent.label })}
      aside={<Button kind="bare" label={t('desk.seeAll')} onPress={onAll} />} none={mine.length === 0 && t('desk.skills.noneOf', { agent: agent.label })} {...adding}
    >
      {mine.length > 10 && <FindField label={t('desk.skills.find')} value={typed} onChange={setTyped} />}
      {shown.map(({ skill, seen: { side, on, canSwitch } }) => {
        const { path } = skill.at.find((one) => one.side === side) ?? skill.at[0]!;
        return (
          <div key={`${path} ${side}`} className="desk-switch">
            <Switch
              label={skill.name} hint={project && side === 'project' ? `${sideName(side, project.name)}. ${skill.about}` : skill.about} on={on} off={canSwitch ? undefined : skill.version === null ? t('desk.skills.closed') : skill.about}
              onChange={(next) => void act(z.unknown(), 'turn', { kind: 'skill', path, agent: agent.id, side, on: next })}
            />
            {skill.version !== null && <output>{number(skill.tokens.listed)}</output>}
            <Button kind="bare" icon={ChevronRight} hint={t('desk.open', { name: skill.name })} onPress={() => open('skills', skill.at[0]!.path)} />
          </div>
        );
      })}
      {trouble}
    </Part>
  );
}

function OneSkill({ path, skill, agents }: { path: string; skill: SkillLine | undefined; agents: OneAgent[] }) {
  const short = useShort();
  const project = useProjectHere();
  const { project: projectId, act, trouble } = useDeskAct();
  const [file, setFile] = useState('SKILL.md');
  const [left, setLeft] = useState<string[]>([]);
  if (!skill) return <Missing page="skills" back={t('desk.skills.name')} name={nameOf(path)} />;
  const [first] = skill.at;
  const folder = first!.path;
  const without = agents.filter(({ id }) => !skill.agents.some((one) => one.id === id));

  async function remove(place: SkillLine['at'][number]): Promise<void> {
    const gone = await act(z.object({ copy: z.string() }), 'remove', { path: place.path, version: skill!.version });
    if (!gone) return;
    tellGone(z.unknown(), skill!.name, `copies/${gone.copy}/back`, { project: projectId });
    if (skill!.at.length === 1 || !place.link) go({ view: 'settings', page: 'skills' }, { replace: true });
  }
  async function copy(agent: OneAgent, side: SideName): Promise<void> {
    const made = await act(MadeSchema, 'copy', { kind: 'skill', path: folder, to: { agent: agent.id, side } });
    if (made) setLeft(made.left);
  }
  const facts: ReactNode = skill.version !== null && <><span>{t('desk.skills.listed', { tokens: skill.tokens.listed })}</span><span>{t('desk.skills.whole', { tokens: skill.tokens.whole })}</span></>;
  return (
    <Inner page="skills" back={t('desk.skills.name')} name={skill.name} note={facts}>
      {skill.about && <p className="wrote about"><bdi>{skill.about}</bdi></p>}
      {left.length > 0 && <Part name={t('desk.leftBehind')}><p className="leaf-words">{left.join(', ')}</p></Part>}
      <Part name={t('desk.whoHas')} aside={<ToAgent label={t('desk.copyTo')} agents={without} takes={(agent, side) => agent[side] !== null} onChoose={copy} />}>
        {skill.agents.flatMap((seen) => agents.filter(({ id }) => id === seen.id).map((agent) => (
          <div key={`${seen.id} ${seen.side}`} className="desk-switch">
            <Logo of={agent.id} />
            <Switch
              label={agent.label} hint={project ? sideName(seen.side, project.name) : undefined} on={seen.on}
              off={seen.canSwitch ? undefined : t(skill.version === null ? 'desk.skills.closedSwitch' : 'desk.skills.noSwitch', { agent: agent.label })}
              onChange={(on) => void act(z.unknown(), 'turn', { kind: 'skill', path: skill.at.find((one) => one.side === seen.side)?.path ?? folder, agent: agent.id, side: seen.side, on })}
            />
          </div>
        )))}
        {without.length > 0 && <p className="leaf-sum">{t('desk.hasNot', { agents: without.map(({ label }) => label).join(', ') })}</p>}
      </Part>
      <Part name={t('desk.where')}>
        {skill.at.map((place) => (
          <Line key={place.path} name={<bdi className="leaf-path"><code>{short(place.path)}</code></bdi>} note={place.link ? t('desk.linkTo', { path: short(place.link) }) : undefined}>
            <Button kind="bare" icon={Trash2} label={t(place.link ? 'desk.dropLink' : 'desk.remove')} onPress={() => remove(place)} />
          </Line>
        ))}
      </Part>
      {skill.version === null ? <Part name={t('desk.words')}><p className="leaf-words">{t('desk.skills.closedLong')}</p></Part> : (
        <Part name={t('desk.words')}>
          {skill.files.length > 0 && (
            <div className="files" role="group" aria-label={t('desk.files')}>
              {['SKILL.md', ...skill.files].map((one) => <Row key={one} lead={<FileText />} name={one} on={one === file} onPress={() => setFile(one)} />)}
            </div>
          )}
          <TextEdit key={file} path={`${folder}/${file}`} />
        </Part>
      )}
      {trouble}
    </Inner>
  );
}
