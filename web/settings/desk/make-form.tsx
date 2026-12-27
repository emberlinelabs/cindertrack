import { useState } from 'react';
import { MadeSchema, type SideName } from '../../../protocol/agent-files.ts';
import { go } from '../../frame/place.ts';
import { Button } from '../../parts/button.tsx';
import { Choice } from '../../parts/choice.tsx';
import { Field } from '../../parts/field.tsx';
import { Logo } from '../../parts/logo.tsx';
import { Menu } from '../../parts/menu.tsx';
import { t } from '../../words/words.ts';
import { shortName } from '../agents.tsx';
import { Line } from '../pieces.tsx';
import { sideName, useProjectHere, type OneAgent } from './ask.ts';
import { Lines, pageOf, useDeskAct } from './shared.tsx';

/** For this project or for all of them; nothing to choose while one looks at all. */
export function SideChoice({ side, onChange }: { side: SideName; onChange: (side: SideName) => void }) {
  const project = useProjectHere();
  if (!project) return null;
  return (
    <Line name={t('settings.scope')}>
      <Choice name={t('settings.scope')} value={side} options={(['project', 'person'] as const).map((value) => ({ value, label: value === 'project' ? project.name : sideName(value, undefined) }))} onChange={onChange} />
    </Line>
  );
}

/** A new skill, or a new helper: its name, when it is good for something, and for whom. The rest is written on its own page. */
export function MakeForm({ kind, agents }: { kind: 'skill' | 'helper'; agents: OneAgent[] }) {
  const project = useProjectHere();
  const [name, setName] = useState('');
  const [about, setAbout] = useState('');
  const [side, setSide] = useState<SideName>(project ? 'project' : 'person');
  const [chosen, choose] = useState<string | null>(null);
  const { act, trouble } = useDeskAct();
  const able = agents.filter((agent) => agent[side] && (kind === 'skill' || agent[side].helpers));
  const agent = able.find(({ id }) => id === chosen) ?? able[0];
  const short = shortName(name);
  const isWhole = short !== '' && about.trim() !== '' && agent !== undefined;

  async function make(): Promise<void> {
    if (!isWhole) return;
    const made = await act(MadeSchema, 'make', { kind, to: { agent: agent.id, side }, name: short, about: about.trim(), words: '' });
    if (made) go({ view: 'settings', page: pageOf(kind === 'skill' ? 'skills' : 'helpers', made.path) }, { replace: true });
  }
  return (
    <form className="desk-form" onSubmit={(event) => { event.preventDefault(); void make(); }}>
      <Field label={t('desk.field.name')} value={name} onChange={setName} wrong={name.trim() !== '' && short === '' ? t('desk.why.bad-name') : undefined} />
      {short !== '' && short !== name.trim() && <small>{t('desk.field.becomes', { name: short })}</small>}
      <Lines label={t(`desk.${kind}s.when`)} hint={t(`desk.${kind}s.whenNote`)} value={about} onChange={setAbout} code={false} />
      <SideChoice side={side} onChange={setSide} />
      {agent && (
        <Line name={t('desk.field.for')} note={kind === 'skill' ? t('desk.skills.forNote') : undefined}>
          <Menu button={<Button opens icon={<Logo of={agent.id} />} label={agent.label} />} items={able.map(({ id, label }) => ({ label, icon: <Logo of={id} />, on: id === agent.id, onPress: () => choose(id) }))} />
        </Line>
      )}
      {trouble}
      <div className="leaf-acts"><Button kind="main" label={t('desk.makeDo')} off={!isWhole} onPress={make} /></div>
      <input type="submit" hidden />
    </form>
  );
}
