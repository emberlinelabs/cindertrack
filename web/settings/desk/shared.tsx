import { Check, ChevronLeft, Minus } from 'lucide-react';
import { useEffect, useId, useState, type ReactNode } from 'react';
import type { z } from 'zod';
import type { SideName } from '../../../protocol/agent-files.ts';
import { addressOf, go, goUp, type Place } from '../../frame/place.ts';
import { tell } from '../../list/way-back.ts';
import { Button } from '../../parts/button.tsx';
import { Fold } from '../../parts/fold.tsx';
import { Logo } from '../../parts/logo.tsx';
import { Menu } from '../../parts/menu.tsx';
import { Notice } from '../../parts/notice.tsx';
import { Loading } from '../../parts/skeleton.tsx';
import { Tip } from '../../parts/tip.tsx';
import { number, t } from '../../words/words.ts';
import { mostSeen, useInUse } from '../in-use.ts';
import { Leaf, useScope } from '../pieces.tsx';
import { sideName, tellDesk, useIsLooking, useProjectHere, whyOf, type OneAgent } from './ask.ts';

export const plain = (text: string): string => text.normalize('NFD').replaceAll(/\p{M}/gu, '').replaceAll('đ', 'd').replaceAll('Đ', 'D').toLowerCase();

/** A page of its own for one thing of a list: `skills:/Users/…`. */
export const pageOf = (page: string, thing: string): string => `${page}:${thing}`;
export const hrefOf = (page: string, thing: string): string => addressOf({ view: 'settings', page: pageOf(page, thing) });
export const open = (page: string, thing: string): void => go({ view: 'settings', page: pageOf(page, thing) });

/** One thing of a list, with the way back to it. */
/** `up`: where it leads back to, if not to `page` of the settings. */
export function Inner({ page = '', up = { view: 'settings', page }, back, name, note, children }: { page?: string; up?: Place; back: string; name: ReactNode; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="desk">
      <Leaf lead={<span className="crumb"><Button kind="bare" icon={ChevronLeft} hint={back} onPress={() => goUp(up)} /></span>} name={<bdi>{name}</bdi>} note={note}>{children}</Leaf>
    </div>
  );
}

/** A list of the desk, and for whom it is. */
export function Outer({ name, note, children }: { name: string; note?: ReactNode; children: ReactNode }) {
  return <div className="desk"><Leaf name={name} note={note} scope="settings.partlyHere">{children}</Leaf></div>;
}

/** An answer of the core: not there yet, not to be had, or here. */
export function Loaded<T>({ answer: { value, error, again }, children }: { answer: { value: T | null; error: Error | null; again: () => void }; children: (value: T) => ReactNode }) {
  if (value !== null) return children(value);
  if (error) return <Notice level="trouble" answers={<Button kind="bare" label={t('state.tryAgain')} onPress={again} />}>{t('settings.loadFailed', { why: whyOf(error) })}</Notice>;
  return <Loading name={t('settings.loading')} />;
}

/** One thing is not in the list. It may have been made a moment ago, so that is said only after a while. */
export function Missing({ page, back, name }: { page: string; back: string; name: string }) {
  const [said, say] = useState<'settings.loading' | 'desk.why.not-found'>('settings.loading');
  useEffect(() => {
    const left = new AbortController();
    AbortSignal.timeout(1500).addEventListener('abort', () => say('desk.why.not-found'), { signal: left.signal });
    return () => left.abort();
  }, []);
  return <Inner {...{ page, back, name }}><p className="desk-empty" role="status">{t(said)}</p></Inner>;
}

/** For acts on the desk: what the core refused, in words, until the next one. */
export function useDeskAct() {
  const [project] = useScope();
  const [why, setWhy] = useState<string | null>(null);
  async function act<T extends z.ZodType>(shape: T, name: string, body: object): Promise<z.infer<T> | null> {
    setWhy(null);
    try {
      return await tellDesk(shape, name, { project, ...body });
    } catch (error) {
      setWhy(whyOf(error));
      return null;
    }
  }
  return { project, act, fail: setWhy, trouble: why !== null && <Notice level="trouble" onClose={() => setWhy(null)}>{t('settings.notSaved', { why })}</Notice> };
}

/** Says what is gone, with the way back. `where` and `body`: what brings it back. */
export function tellGone(shape: z.ZodType, name: string, where: string, body: object): void {
  tell(() => t('desk.gone', { name }), async () => {
    try {
      await tellDesk(shape, where, body);
    } catch (error) {
      tell(() => t('desk.notBack', { name, why: whyOf(error) }));
    }
  });
}

/** Where something for an agent can go: to the person's own side, or to that of the project one looks at. */
export function ToAgent({ label, agents, takes, onChoose }: { label: string; agents: OneAgent[]; takes: (agent: OneAgent, side: SideName) => boolean; onChoose: (agent: OneAgent, side: SideName) => void }) {
  const project = useProjectHere();
  const sides: SideName[] = project ? ['project', 'person'] : ['person'];
  const items = agents.flatMap((agent) => sides.filter((side) => takes(agent, side)).map((side) => ({ label: agent.label, ...(project && { fact: sideName(side, project.name) }), icon: <Logo of={agent.id} />, onPress: () => onChoose(agent, side) })));
  if (items.length === 0) return null;
  return <Menu button={<Button opens label={label} />} items={items} />;
}

/** Under the agents, while there may be more of them. */
export const StillLooking = () => (useIsLooking() ? <p className="desk-empty" role="status">{t('desk.looking')}</p> : null);

/** A line for each agent; of many, those that are not in use stand folded. `of`: the one that is chosen, always to be seen. */
export function EachAgent({ agents, of, children }: { agents: OneAgent[]; of: string | null; children: (agent: OneAgent) => ReactNode }) {
  const [isOpen, setOpen] = useState(false);
  const inUse = useInUse(agents);
  const others = agents.filter((one) => !inUse.includes(one));
  return (
    <>
      {inUse.map((one) => children(one))}
      {others.length > 0 && (
        <Fold name={t('settings.agent.others', { count: others.length })} open={isOpen || others.some(({ id }) => id === of)} onOpen={setOpen}>
          {others.map((one) => children(one))}
        </Fold>
      )}
    </>
  );
}

export interface SeenRow {
  key: string;
  name: string;
  under?: ReactNode;
  /** The page of the settings that is about it. */
  href: string;
  /** Agents that have it. */
  has: ReadonlyMap<string, 'on' | 'off'>;
  tokens?: number | null;
  /** Words it is found by besides its name. */
  also?: string;
}

const few = 10;
const many = 100;
/** So many agents are named by their logos in one cell. */
const mostNamed = 4;

/** Which agent has what: a line for each thing, a column for each agent, or one for all where they are too many. */
export function SeenTable({ name, rows, agents, tokensNote, find }: { name: string; rows: SeenRow[]; agents: OneAgent[]; tokensNote?: string; find: string }) {
  const [typed, setTyped] = useState('');
  const [isWhole, setWhole] = useState(false);
  const wanted = plain(typed.trim());
  const found = wanted ? rows.filter((row) => plain(`${row.name} ${row.also ?? ''}`).includes(wanted)) : rows;
  const shown = isWhole ? found : found.slice(0, many);
  const isSummed = agents.length > mostSeen;
  return (
    <>
      {rows.length > few && <FindField label={find} value={typed} onChange={setTyped} />}
      {found.length === 0 && <p className="desk-empty">{t('desk.nothingFound', { words: typed.trim() })}</p>}
      {found.length > 0 && (
        <table className="seen">
          <thead>
            <tr>
              <th scope="col">{name}</th>
              {isSummed ? <th scope="col" className="who">{t('settings.groups.agents')}</th> : agents.map(({ id, label }) => <th key={id} scope="col" className="of-agent"><Tip text={label}><span><Logo of={id} /></span></Tip></th>)}
              {tokensNote && <th scope="col" className="tokens">{tokensNote}</th>}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={row.key}>
                <th scope="row"><a href={row.href}><bdi>{row.name}</bdi></a>{row.under && <small>{typeof row.under === 'string' ? <bdi>{row.under}</bdi> : row.under}</small>}</th>
                {isSummed ? <SummedCell agents={agents} has={row.has} /> : agents.map((agent) => <SeenCell key={agent.id} agent={agent} how={row.has.get(agent.id)} />)}
                {tokensNote && <td className="tokens">{row.tokens != null && number(row.tokens)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {found.length > shown.length && <div className="leaf-acts"><Button label={t('desk.showAll', { count: found.length })} onPress={() => setWhole(true)} /></div>}
    </>
  );
}

function SeenCell({ agent, how }: { agent: OneAgent; how: 'on' | 'off' | undefined }) {
  return <td className="of-agent" data-how={how ?? 'none'}>{how && <SeenMark agent={agent} how={how} />}</td>;
}

/** Many agents in one cell: a few by their logos, more of them in words. */
function SummedCell({ agents, has }: { agents: OneAgent[]; has: SeenRow['has'] }) {
  const those = agents.filter(({ id }) => has.has(id));
  if (those.length <= mostNamed) return <td className="who">{those.map((agent) => <span key={agent.id} data-how={has.get(agent.id)}><SeenMark agent={agent} how={has.get(agent.id)!} /></span>)}</td>;
  const off = those.filter(({ id }) => has.get(id) === 'off').length;
  return <td className="who">{those.length === agents.length ? t('desk.allHave') : t('desk.someHave', { count: those.length, all: agents.length })}{off > 0 && t('desk.off', { count: off })}</td>;
}

/** The logo is for where no head of a table names the agent. */
function SeenMark({ agent: { id, label }, how }: { agent: OneAgent; how: 'on' | 'off' }) {
  return (
    <>
      <span className="as-logo" aria-hidden="true"><Logo of={id} /></span>
      {how === 'on' ? <Check aria-hidden="true" /> : <Minus aria-hidden="true" />}
      <span className="sr-only">{t(how === 'on' ? 'desk.has' : 'desk.hasOff', { agent: label })}</span>
    </>
  );
}

export function FindField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <input className="desk-find" type="search" aria-label={label} placeholder={label} value={value} autoComplete="off" spellCheck={false} onChange={(event) => onChange(event.target.value)} />;
}

/** Several lines of text, such as variables one below the other. */
export function Lines({ label, hint, value, onChange, wrong, rows = 3, code = true }: { label: string; hint?: string; value: string; onChange: (value: string) => void; wrong?: string; rows?: number; code?: boolean }) {
  const id = useId();
  const more = [hint && `${id}-hint`, wrong && `${id}-wrong`].filter(Boolean).join(' ');
  return (
    <div className="lines">
      <label htmlFor={id}>{label}</label>
      {hint && <small id={`${id}-hint`}>{hint}</small>}
      <textarea
        id={id} rows={rows} value={value} data-code={code || undefined} dir={code ? 'ltr' : 'auto'} spellCheck={!code} autoComplete="off" autoCapitalize="off"
        aria-invalid={wrong !== undefined || undefined} aria-describedby={more || undefined} onChange={(event) => onChange(event.target.value)}
      />
      {wrong && <small id={`${id}-wrong`} data-wrong="" role="alert">{wrong}</small>}
    </div>
  );
}
