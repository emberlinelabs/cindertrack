import { FlaskConical, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod';
import type { SideName } from '../../../protocol/agent-files.ts';
import { HooksSchema, HookTriedSchema, sampleOf, type HookLine, type Hooks as All, type HookTried } from '../../../protocol/hooks.ts';
import { useKept } from '../../frame/kept.ts';
import { tell } from '../../list/way-back.ts';
import { Button } from '../../parts/button.tsx';
import { Code } from '../../parts/code.tsx';
import { Dialog } from '../../parts/dialog.tsx';
import { Field } from '../../parts/field.tsx';
import { Logo } from '../../parts/logo.tsx';
import { Menu, type MenuItem } from '../../parts/menu.tsx';
import { Notice } from '../../parts/notice.tsx';
import { Switch } from '../../parts/switch.tsx';
import { facts, number, t } from '../../words/words.ts';
import { Part } from '../pieces.tsx';
import { nameOf, sideName, useDesk, useOneAgents, useProjectHere, useShort, type OneAgent } from './ask.ts';
import { SideChoice } from './make-form.tsx';
import { Lines, Loaded, Outer, StillLooking, useDeskAct } from './shared.tsx';

const named = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'PostToolUse', 'Notification', 'SubagentStart', 'SubagentStop', 'PreCompact', 'PostCompact', 'Interrupt', 'Stop', 'SessionEnd'] as const;
/** When it runs, in words; an event of a newer agent keeps the name it has there. */
const whenOf = (event: string) => (named.some((one) => one === event) ? t(`desk.hooks.on.${event as (typeof named)[number]}`) : event);
const orderOf = (event: string) => (named as readonly string[]).indexOf(event) + 1 || named.length + 1;
const keyOf = ({ agent, side, file, event, version, spot, id }: HookLine) => id ?? [agent, side, file, event, version, spot?.group, spot?.index].join(' ');

/** Commands the agents run by themselves when something happens: seen, written, switched off and tried. */
export function Hooks() {
  const answer = useDesk('hooks', HooksSchema);
  const agents = useOneAgents();
  const [isMaking, setMaking] = useState(false);
  return (
    <Outer name={t('desk.hooks.name')} note={t('desk.hooks.note')} make={<Button icon={Plus} label={t('desk.add')} off={!answer.value || !agents} onPress={() => setMaking(true)} />}>
      <Loaded answer={answer}>
        {(all) => (agents ? (
          <>
            {isMaking && <NewHook all={all} agents={agents} onClose={() => setMaking(false)} />}
            <AllHooks all={all} agents={agents} />
          </>
        ) : <p className="desk-empty" role="status">{t('desk.looking')}</p>)}
      </Loaded>
    </Outer>
  );
}

function AllHooks({ all: { hooks, troubles, agents: places }, agents }: { all: All; agents: OneAgent[] }) {
  const able = agents.filter(({ id }) => places.some(({ agent }) => agent === id));
  /** What is open below one of them. */
  const [open, setOpen] = useKept<{ key: string; is: 'change' | 'try' } | null>('hooks open', null);
  return (
    <>
      {troubles.filter((one) => able.some(({ id }) => id === one.agent)).map(({ file, line, text }) => (
        <Notice key={file} level="trouble" name={line === null ? t('desk.servers.closed', { file: nameOf(file) }) : t('desk.servers.broken', { file: nameOf(file), line })}>{line === null && text}</Notice>
      ))}
      {able.map(({ id, label }) => {
        const mine = hooks.filter(({ agent }) => agent === id).sort((a, b) => orderOf(a.event) - orderOf(b.event));
        const its = places.filter(({ agent }) => agent === id);
        const off = its.find(({ allOff }) => allOff !== null)?.allOff;
        const command = its.find(({ asksWith }) => asksWith !== null)?.asksWith;
        return (
          <Part key={id} name={label}>
            {off && <Notice level="info">{t('desk.hooks.allOff', { file: nameOf(off) })}</Notice>}
            {mine.length === 0 && <p className="desk-empty">{t('desk.hooks.none')}</p>}
            {mine.map((hook) => (
              <OneHook key={keyOf(hook)} hook={hook} events={its.find(({ side }) => side === hook.side)!.events} open={open?.key === keyOf(hook) ? open.is : null} onOpen={(is) => setOpen(is && { key: keyOf(hook), is })} />
            ))}
            {mine.length > 0 && command && <p className="leaf-sum">{t('desk.hooks.asksItself', { agent: label, command })}</p>}
          </Part>
        );
      })}
      <StillLooking />
    </>
  );
}

type Events = All['agents'][number]['events'];

function OneHook({ hook, events, open, onOpen }: { hook: HookLine; events: Events; open: 'change' | 'try' | null; onOpen: (is: 'change' | 'try' | null) => void }) {
  const project = useProjectHere();
  const { act, trouble } = useDeskAct();
  const name = facts(whenOf(hook.event), hook.matcher);
  const isCommand = hook.kind === 'command';
  const turn = (on: boolean) => act(z.unknown(), 'hooks/turn', { spot: hook.spot, id: hook.id, version: hook.version, on });
  // Nothing of it is kept, so it goes only after a yes.
  const [isAsking, setAsking] = useState(false);
  const remove = async () => {
    setAsking(false);
    const gone = await (hook.spot ? act(z.unknown(), 'hooks', { agent: hook.agent, side: hook.side, spot: hook.spot, version: hook.version, hook: null }) : act(z.unknown(), 'hooks/drop', { id: hook.id }));
    if (gone !== null) tell(() => t('desk.gone', { name }));
  };
  const items: (MenuItem | 'line')[] = [
    ...(isCommand && hook.spot ? [{ label: t('desk.hooks.change'), icon: Pencil, onPress: () => onOpen('change') }] : []),
    ...(isCommand ? [{ label: t('desk.hooks.try'), icon: FlaskConical, onPress: () => onOpen('try') }] : []),
    'line', { label: t('desk.remove'), icon: Trash2, danger: true, onPress: () => setAsking(true) },
  ];
  return (
    <div className="hook">
      <div className="desk-switch">
        <Switch
          label={name} on={hook.spot !== null} onChange={(on) => void turn(on)}
          hint={facts(project && sideName(hook.side, project.name), hook.spot === null && t('desk.hooks.offHere', { file: nameOf(hook.file) }), hook.timeout !== null && t('desk.hooks.after', { count: hook.timeout }), !isCommand && t('desk.hooks.noCommand', { kind: hook.kind })) || undefined}
        />
        <Menu button={<Button kind="bare" icon={MoreHorizontal} hint={t('desk.more', { name })} />} items={items} />
      </div>
      <Code text={hook.line} />
      {trouble}
      {open === 'change' && <ChangeHook hook={hook} events={events} onClose={() => onOpen(null)} />}
      {open === 'try' && <TryHook hook={hook} onClose={() => onOpen(null)} />}
      <Dialog
        name={t('schedule.removeName', { name })} open={isAsking} onClose={() => setAsking(false)}
        answers={<><Button label={t('desk.cancel')} onPress={() => setAsking(false)} /><Button label={t('desk.remove')} onPress={remove} /></>}
      >
        <Code text={hook.line} />
      </Dialog>
    </div>
  );
}

interface Draft {
  event: string;
  matcher: string;
  command: string;
  timeout: string;
}
const secondsIn = (text: string): number | null | undefined => {
  if (!text.trim()) return null;
  const seconds = Number(text.replace(',', '.'));
  return seconds > 0 && seconds <= 86_400 ? seconds : undefined;
};

function Fields({ draft, events, onChange }: { draft: Draft; events: Events; onChange: (draft: Draft) => void }) {
  const set = (part: Partial<Draft>) => onChange({ ...draft, ...part });
  const { matches } = events.find(({ name }) => name === draft.event) ?? { matches: true };
  return (
    <>
      <div className="hook-when">
        <span>{t('desk.hooks.when')}</span>
        <Menu button={<Button opens label={whenOf(draft.event)} />} items={events.toSorted((a, b) => orderOf(a.name) - orderOf(b.name)).map(({ name }) => ({ label: whenOf(name), fact: name, on: name === draft.event, onPress: () => set({ event: name }) }))} />
      </div>
      {matches && <Lines label={t('desk.hooks.matcher')} hint={t('desk.hooks.matcherHint')} rows={1} value={draft.matcher} onChange={(matcher) => set({ matcher: matcher.replaceAll('\n', '') })} />}
      <Lines label={t('desk.hooks.command')} hint={t('desk.hooks.commandHint')} rows={2} value={draft.command} onChange={(command) => set({ command })} />
      <Field label={t('desk.hooks.seconds')} kind="number" unit={t('desk.hooks.secondsUnit')} value={draft.timeout} onChange={(timeout) => set({ timeout })} wrong={secondsIn(draft.timeout) === undefined ? t('desk.hooks.secondsWrong') : undefined} />
    </>
  );
}
const canSave = (draft: Draft) => draft.command.trim() !== '' && secondsIn(draft.timeout) !== undefined;
const hookOf = ({ event, matcher, command, timeout }: Draft, events: Events) => ({ event, matcher: events.find(({ name }) => name === event)?.matches === false ? '' : matcher, command: command.trim(), timeout: secondsIn(timeout) });

function ChangeHook({ hook, events, onClose }: { hook: HookLine; events: Events; onClose: () => void }) {
  const { act, trouble } = useDeskAct();
  const [draft, setDraft] = useState<Draft>({ event: hook.event, matcher: hook.matcher, command: hook.line, timeout: hook.timeout === null ? '' : String(hook.timeout) });
  const save = async () => {
    if ((await act(z.unknown(), 'hooks', { agent: hook.agent, side: hook.side, spot: hook.spot, version: hook.version, hook: hookOf(draft, events) })) !== null) onClose();
  };
  return (
    <div className="desk-form">
      <Fields draft={draft} events={events} onChange={setDraft} />
      {trouble}
      <div className="leaf-acts"><Button label={t('desk.edit.save')} off={!canSave(draft)} onPress={save} /><Button kind="bare" label={t('desk.cancel')} onPress={onClose} /></div>
    </div>
  );
}

function NewHook({ all, agents, onClose }: { all: All; agents: OneAgent[]; onClose: () => void }) {
  const project = useProjectHere();
  const [side, setSide] = useState<SideName>(project ? 'project' : 'person');
  const able = agents.filter(({ id }) => all.agents.some((one) => one.agent === id && one.side === side));
  const [chosen, choose] = useState<string | null>(null);
  const agent = able.find(({ id }) => id === chosen) ?? able[0];
  const place = all.agents.find((one) => one.agent === agent?.id && one.side === side);
  const [draft, setDraft] = useState<Draft>({ event: 'PostToolUse', matcher: '', command: '', timeout: '' });
  const short = useShort();
  const { act, trouble } = useDeskAct();
  const events = place?.events ?? [];
  const isKnown = events.some(({ name }) => name === draft.event);
  const add = async () => {
    if ((await act(z.unknown(), 'hooks', { agent: agent!.id, side, spot: null, version: null, hook: hookOf(draft, events) })) !== null) onClose();
  };
  return (
    <Part name={t('desk.hooks.make')}>
      <div className="desk-form">
        <SideChoice side={side} onChange={setSide} />
        <div className="hook-when">
          <span>{t('desk.field.for')}</span>
          <Menu button={<Button opens label={agent?.label ?? t('desk.nothing')} />} items={able.map(({ id, label }) => ({ label, icon: <Logo of={id} />, on: id === agent?.id, onPress: () => choose(id) }))} />
        </div>
        <Fields draft={draft} events={events} onChange={setDraft} />
        {place && <small>{t('desk.hooks.goesTo', { file: short(place.file) })}</small>}
        {side === 'project' && <small>{t('desk.hooks.inGit')}</small>}
        {trouble}
        <div className="leaf-acts"><Button kind="main" label={t('desk.makeDo')} off={!agent || !isKnown || !canSave(draft)} onPress={add} /><Button kind="bare" label={t('desk.cancel')} onPress={onClose} /></div>
      </div>
    </Part>
  );
}

/** Only these two are no answer: a hook that stops something does what it is there for. */
const bad: HookTried['verdict'][] = ['fails', 'late'];

function TryHook({ hook, onClose }: { hook: HookLine; onClose: () => void }) {
  const { act, trouble } = useDeskAct();
  const [input, setInput] = useState(() => sampleOf(hook.event, hook.matcher));
  const [tried, setTried] = useState<HookTried | null>(null);
  const run = async () => {
    setTried(null);
    setTried(await act(HookTriedSchema, 'hooks/try', { spot: hook.spot, id: hook.id, version: hook.version, input }));
  };
  return (
    <div className="desk-form">
      <Lines label={t('desk.hooks.event')} hint={t('desk.hooks.tryNote')} rows={8} value={input} onChange={setInput} />
      {trouble}
      <div className="leaf-acts"><Button label={t('desk.hooks.run')} onPress={run} /><Button kind="bare" label={t('desk.cancel')} onPress={onClose} /></div>
      {tried && (
        <div role="status">
          <Notice level={bad.includes(tried.verdict) ? 'trouble' : 'info'} name={t(`desk.hooks.verdict.${tried.verdict}`)}>
            {facts(tried.code !== null && t('desk.hooks.code', { code: String(tried.code) }), t('desk.hooks.took', { seconds: number(Math.round(tried.took / 100) / 10) }))}
          </Notice>
          {[tried.out, tried.said].filter(Boolean).map((text) => <Code key={text} text={text} />)}
        </div>
      )}
    </div>
  );
}
