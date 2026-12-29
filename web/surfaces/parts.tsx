import { ChevronRight, ExternalLink, TriangleAlert } from 'lucide-react';
import { Fragment, useId, useState, type FC, type ReactNode } from 'react';
import { DiffView } from '../chat/diff-view.tsx';
import { leadsTo } from '../chat/links.ts';
import { Prose } from '../chat/markdown.tsx';
import { useKept } from '../frame/kept.ts';
import { Button as Press } from '../parts/button.tsx';
import { Code as CodePart } from '../parts/code.tsx';
import { Mark, type MarkState } from '../parts/mark.tsx';
import { ShareBar } from '../parts/share-bar.tsx';
import { t } from '../words/words.ts';
import { agreedWords } from './asks.tsx';
import { Chart } from './chart.tsx';
import { Compare } from './compare.tsx';
import { Missing, Part } from './drawing.tsx';
import { useBinding, useFault, useGround, useReader, useText, useValue, type Component } from './ground.ts';
import { icons, pointing } from './icons.ts';
import { CheckBox, ChoicePicker, DateTimeInput, Slider, TextField } from './inputs.tsx';
import { LivePanel } from './live-panel.tsx';
import { Log } from './log.tsx';
import { Table, type Column } from './table.tsx';
import { asPicture, asText, exact, isFields, placeOf, type Spot } from './values.ts';
import './parts.css';

export interface Drawn {
  its: Component;
  spot: Spot;
}
const labelOf = (its: Component): unknown => its.label ?? (isFields(its['@accessibility']) ? its['@accessibility'].label : undefined);

// ---- What is read

/** Signs of Markdown. Most texts of a drawing are a few plain words, and a thousand of those must cost nothing. */
const isWritten = /[*_`#[\]<>|~\n\\]|^\s*(?:[-+]|\d+[.)])\s|https?:/;
const toneMarks = { good: <Mark state="passed" />, bad: <Mark state="failed" />, warn: <TriangleAlert aria-hidden /> };

function Text({ its, spot }: Drawn) {
  const text = useText(its.text, spot);
  const mark = toneMarks[its.tone as 'good'];
  return (
    <div className="surface-text wrote" data-small={its.variant === 'caption' || undefined} data-tone={its.tone as string | undefined}>
      {mark}
      {isWritten.test(text) ? <Prose text={text} /> : <p dir="auto">{text}</p>}
    </div>
  );
}

function Image({ its, spot }: Drawn) {
  const { openPicture } = useGround();
  const src = asPicture(useValue(its.url, spot));
  const name = useText(its.description ?? labelOf(its), spot);
  const [broken, setBroken] = useState('');
  if (!src) return null;
  if (broken === src) return <p className="surface-missing">{t('surface.missingPicture', { path: name || src })}</p>;
  const picture = <img src={src} alt={name} loading="lazy" decoding="async" onError={() => setBroken(src)} />;
  if (its.variant === 'icon' || its.variant === 'avatar') return <span className="surface-picture" data-size={its.variant}>{picture}</span>;
  return (
    <figure className="surface-picture" data-size={its.variant as string | undefined} data-fit={its.fit as string | undefined}>
      <button type="button" aria-label={name || t('chat.zoom')} onClick={() => openPicture(src, name)}>{picture}</button>
      {name && <figcaption dir="auto">{name}</figcaption>}
    </figure>
  );
}

function Icon({ its, spot }: Drawn) {
  const name = useText(its.name, spot);
  const Its = icons[name];
  const label = useText(labelOf(its), spot);
  if (!Its) return <small className="surface-word">{name}</small>;
  return <Its className="surface-icon" data-points={pointing.has(name) || undefined} role={label ? 'img' : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : true} />;
}

function Video({ its, spot }: Drawn) {
  const poster = asPicture(useValue(its.posterUrl, spot));
  return <video className="surface-video" controls preload="metadata" src={asPicture(useValue(its.url, spot))} poster={poster || undefined} aria-label={useText(labelOf(its), spot) || undefined} />;
}

function AudioPlayer({ its, spot }: Drawn) {
  const name = useText(its.description, spot);
  return <figure className="surface-audio">{name && <figcaption>{name}</figcaption>}<audio controls preload="metadata" src={asPicture(useValue(its.url, spot))} aria-label={name || undefined} /></figure>;
}

const Code = ({ its, spot }: Drawn) => <CodePart text={useText(its.text, spot)} language={its.language as string | undefined} />;

/** A patch of one file or of several, as `git diff` writes it. */
function Difference({ its, spot }: Drawn) {
  const text = useText(its.text, spot);
  const files = text.split(/^(?=diff --git )/m).filter((part) => part.trim() !== '');
  return (
    <div className="surface-difference">
      {files.map((file, index) => {
        const path = file.match(/^\+\+\+ (?:b\/)?(.+)$/m)?.[1] ?? file.match(/^diff --git a\/\S+ b\/(.+)$/m)?.[1] ?? '';
        const from = file.search(/^@@ /m);
        return <Fragment key={path || index}>{path && path !== '/dev/null' && <p><code dir="ltr">{path}</code></p>}<DiffView path={path} diff={from < 0 ? file : file.slice(from)} /></Fragment>;
      })}
    </div>
  );
}

function Progress({ its, spot }: Drawn) {
  const id = useId();
  const [value, of] = [Number(useValue(its.value, spot) ?? 0), Number(useValue(its.of, spot) ?? 1)];
  const label = useText(its.label, spot);
  const share = of > 0 && Number.isFinite(value) ? Math.min(1, Math.max(0, value / of)) : 0;
  const said = of === 1 && value <= 1 ? `${exact(Math.round(share * 1000) / 10)}%` : `${exact(value)} / ${exact(of)}`;
  return (
    <div className="surface-progress">
      <span id={id}><bdi>{label}</bdi></span>
      <bdi dir="ltr">{said}</bdi>
      <ShareBar value={share} aria-labelledby={label ? id : undefined} aria-label={label ? undefined : t('surface.states.working')} aria-valuetext={said} />
    </div>
  );
}

const states: Record<string, MarkState> = {
  queued: 'queued', working: 'working', ready: 'ready', done: 'done', failed: 'failed', unchecked: 'unchecked', asks: 'asks', passed: 'passed',
  // What the core says of chats and goals.
  resting: 'done', asking: 'asks', lost: 'failed', 'needs-you': 'asks', landing: 'working', dropped: 'unchecked',
};
function Stated({ state, label, word }: { state: string; label: ReactNode; word?: boolean }) {
  const known = states[state];
  const says = known ? t(`surface.states.${known}`) : state;
  return <span className="surface-state" data-state={known}><Mark state={known ?? 'unchecked'} label={word ? undefined : says} />{label && <bdi>{label}</bdi>}{(word || !label) && <small>{says}</small>}</span>;
}
const State = ({ its, spot }: Drawn) => <Stated state={useText(its.state, spot)} label={useText(its.label, spot)} />;

function Steps({ its, spot }: Drawn) {
  const given = useValue(its.steps, spot);
  const steps = Array.isArray(given) ? given.map((step) => (isFields(step) ? { label: asText(step.label), state: asText(step.state ?? 'queued') } : { label: asText(step), state: 'queued' })) : [];
  const at = steps.findIndex(({ state }) => state === 'working');
  return (
    <ol className="surface-steps" aria-label={t('surface.steps')}>
      {steps.map(({ label, state }, index) => <li key={index} data-state={state} aria-current={index === at ? 'step' : undefined}><Stated state={state} label={label} word /></li>)}
    </ol>
  );
}

const TablePart = ({ its, spot }: Drawn) => (
  <Table id={its.id} rows={useValue(its.rows, spot)} columns={columnsOf(its.columns)} label={useText(labelOf(its), spot)} hasFilter={its.filter === true} />
);
/** Plain A2UI may give names alone. */
const columnsOf = (given: unknown): Column[] | undefined =>
  Array.isArray(given) ? given.map((one) => (isFields(one) ? { key: asText(one.key), label: asText(one.label ?? one.key) } : { key: asText(one), label: asText(one) })) : undefined;

const ChartPart = ({ its, spot }: Drawn) => (
  <Chart points={useValue(its.points, spot)} as={(its.as as 'line' | undefined) ?? 'line'} x={its.x as string | undefined} y={its.y === undefined ? undefined : ([its.y].flat() as string[])} label={useText(labelOf(its), spot)} />
);
const LogPart = ({ its, spot }: Drawn) => <Log text={useText(its.text, spot)} label={useText(labelOf(its), spot)} />;
const ComparePart = ({ its, spot }: Drawn) => {
  const items = useValue(its.items, spot);
  return <Compare items={Array.isArray(items) ? items.filter(isFields).map(({ url, label, missing }) => ({ url: asPicture(url), label: asText(label), ...(missing !== undefined && { missing: asText(missing) }) })) : []} />;
};

// ---- What holds others

const mostRepeated = 200;
/** The parts in it, or one part for each entry of a list. */
function Children({ of, spot }: { of: unknown; spot: Spot }) {
  const { parts } = useGround();
  const repeated = isFields(of) ? of : null;
  const list = useValue(repeated ? { '@path': repeated.path } : null, spot);
  const [most, setMost] = useState(mostRepeated);
  if (!repeated) return Array.isArray(of) && of.map((id: string) => <Weighed key={id} weight={parts.get(id)?.weight}><Part id={id} spot={spot} /></Weighed>);
  if (!Array.isArray(list)) return null;
  const place = placeOf(String(repeated.path), spot);
  const left = list.length - most;
  return (
    <>
      {list.slice(0, most).map((_, index) => <Part key={index} id={String(repeated.componentId)} spot={{ at: `${place}/${index}`, index }} />)}
      {left > 0 && <Press kind="bare" label={t('surface.moreParts', { count: Math.min(left, mostRepeated) })} onPress={() => setMost(most + mostRepeated)} />}
    </>
  );
}
const Weighed = ({ weight, children }: { weight: unknown; children: ReactNode }) => (typeof weight === 'number' && weight > 0 ? <div className="surface-weighed" style={{ flexGrow: weight }}>{children}</div> : children);

const Row = ({ its, spot }: Drawn) => <div className="surface-row" data-justify={its.justify as string | undefined} data-align={its.align as string | undefined}><Children of={its.children} spot={spot} /></div>;
const Column = ({ its, spot }: Drawn) => <div className="surface-column" data-justify={its.justify as string | undefined} data-align={its.align as string | undefined}><Children of={its.children} spot={spot} /></div>;
const List = ({ its, spot }: Drawn) => <div className={its.direction === 'horizontal' ? 'surface-row' : 'surface-column'} data-align={its.align as string | undefined}><Children of={its.children} spot={spot} /></div>;
const Grid = ({ its, spot }: Drawn) => <div className="surface-grid" data-columns={typeof its.columns === 'number' ? Math.min(6, Math.max(1, Math.round(its.columns))) : undefined}><Children of={its.children} spot={spot} /></div>;
/** A group: a hairline over it, no box. The surface itself is one already. */
const Card = ({ its, spot }: Drawn) => <div className="surface-card"><Part id={String(its.child)} spot={spot} /></div>;
const Divider = ({ its }: Drawn) => (its.axis === 'vertical' ? <span className="surface-upright" aria-hidden /> : <hr className="surface-line" />);

function Tabs({ its, spot }: Drawn) {
  const { surfaceId } = useGround();
  const id = useId();
  const [open, setOpen] = useKept(`surface ${surfaceId} ${its.id} ${spot.at}`, 0);
  const tabs = (Array.isArray(its.tabs) ? its.tabs : []).filter(isFields);
  const titles = useValue(tabs.map(({ title }) => title), spot) as unknown[];
  const at = Math.min(open, tabs.length - 1);
  if (at < 0) return null;
  return (
    <div className="surface-tabs">
      <div
        role="tablist"
        onKeyDown={(event) => {
          const [back, on] = getComputedStyle(event.currentTarget).direction === 'rtl' ? ['ArrowRight', 'ArrowLeft'] : ['ArrowLeft', 'ArrowRight'];
          const next = { [back]: (at + tabs.length - 1) % tabs.length, [on]: (at + 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
          if (next === undefined) return;
          event.preventDefault();
          setOpen(next);
          (event.currentTarget.children[next] as HTMLElement).focus();
        }}
      >
        {tabs.map((tab, index) => (
          <button key={String(tab.child)} type="button" role="tab" id={`${id}${index}`} aria-selected={index === at} aria-controls={index === at ? `${id}panel` : undefined} tabIndex={index === at ? 0 : -1} onClick={() => setOpen(index)}>
            <bdi>{asText(titles[index])}</bdi>
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}panel`} aria-labelledby={`${id}${at}`}><Part key={at} id={String(tabs[at]!.child)} spot={spot} /></div>
    </div>
  );
}

/** Opens in place. A window over the page is the app's own way to ask, and no agent gets to look like that. */
function Modal({ its, spot }: Drawn) {
  const [open, setOpen] = useState(false);
  const { parts } = useGround();
  const id = useId();
  const trigger = parts.get(String(its.trigger));
  const words = useText(useWords(trigger?.component === 'Button' ? trigger.child : its.trigger), spot);
  return (
    <div className="surface-opens" data-open={open || undefined}>
      <button type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}><ChevronRight aria-hidden className="small" /><bdi>{words || t('surface.more')}</bdi></button>
      {open && <div id={id}><Part id={String(its.content)} spot={spot} /></div>}
    </div>
  );
}

// ---- What is pressed

/** The words of a part that names a button. */
function useWords(id: unknown): unknown {
  const { parts } = useGround();
  const walk = (one: unknown, depth: number): unknown => {
    const its = parts.get(String(one));
    if (!its || depth > 5) return undefined;
    if (its.component === 'Text') return its.text;
    if (its.component === 'Icon') return undefined;
    for (const child of [its.child, ...(Array.isArray(its.children) ? its.children : [])]) {
      const found = child !== undefined && walk(child, depth + 1);
      if (found) return found;
    }
    return undefined;
  };
  return walk(id, 0);
}

function Button({ its, spot }: Drawn) {
  const { mainId, tell, run, parts } = useGround();
  const read = useReader(spot);
  const label = useText(useWords(its.child), spot).replaceAll(/[*_`#]/g, '');
  const child = parts.get(String(its.child));
  const icon = icons[String(child?.component === 'Icon' ? child.name : '')];
  const action = isFields(its.action) ? its.action : {};
  const event = isFields(action.event) ? action.event : null;
  const call = isFields(action.functionCall) ? action.functionCall : null;
  const args = isFields(call?.args) ? call.args : {};
  const binding = useBinding(call?.['@call'] === 'run' ? String(args.id) : null);
  const fault = useFault(its['@checks'], spot);
  const address = useText(call?.['@call'] === 'openUrl' ? args.url : undefined, spot);
  const leads = address ? leadsTo(address) : null;
  const kind = its.id === mainId ? 'main' : its.variant === 'borderless' ? 'bare' : 'plain';

  if (call?.['@call'] === 'openUrl')
    return leads ? <a className="surface-away" href={leads.href} target="_blank" rel="noopener noreferrer"><bdi>{label || leads.host}</bdi><small>{t('surface.to', { host: leads.host })}</small><ExternalLink aria-hidden className="small" /></a> : <Missing what={address} />;
  const press = () => (call ? run(String(args.id)) : event ? tell(asText(event.name), (read(event.context ?? {}) ?? {}) as Record<string, unknown>) : undefined);
  const isLost = call !== null && !binding;
  // The person has agreed to it under its label. Where other words stand on the button, it says what it does.
  const does = binding && binding.label !== label ? agreedWords(binding.does) : null;
  return (
    <span className="surface-button">
      <Press
        kind={kind} icon={icon} label={label || (icon ? undefined : asText(event?.name))} hint={icon && !label ? String(child?.name) : undefined}
        busy={binding?.state === 'running' && t('surface.running')} off={fault !== null || isLost} onPress={press}
      />
      {fault && <small>{fault}</small>}
      {does && <small><code dir="auto">{does}</code></small>}
      {binding?.state === 'failed' && <small data-failed role="status">{binding.ran?.said ?? t('surface.actionFailed', { label: binding.label })}</small>}
    </span>
  );
}

export const drawn: Record<string, FC<Drawn>> = {
  Text, Image, Icon, Video, AudioPlayer, Row, Column, List, Card, Tabs, Modal, Divider, Button, TextField, CheckBox, ChoicePicker, Slider, DateTimeInput,
  Grid, Compare: ComparePart, Table: TablePart, Chart: ChartPart, Code, Difference, Log: LogPart, Panel: LivePanel, Progress, State, Steps,
};
