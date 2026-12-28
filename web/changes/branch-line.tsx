import { Bot, Check, ExternalLink, GitBranch, GitPullRequest } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Branch, Fetched, FolderChanges, Made, Merged, NoHub, Pulled, Pushed, Request, Switched, Trouble, Way } from '../../protocol/git.ts';
import { saidOfHub, type PullWatch, type PullWords } from '../../protocol/pulls.ts';
import { dropAll } from '../list/way-back.ts';
import { useOnScreen } from '../live/on-screen.ts';
import { useLineState } from '../live/use-store.ts';
import { askCore } from '../panels/ask-core.ts';
import { Button } from '../parts/button.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Field } from '../parts/field.tsx';
import { Mark } from '../parts/mark.tsx';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { Switch } from '../parts/switch.tsx';
import { facts, said, t } from '../words/words.ts';
import { BranchName } from './branch-name.tsx';
import { useProposal } from './proposal.tsx';
import { stopOf, troubleOf, type Stop } from './stuck.ts';
import './branch-line.css';

type Here = Extract<FolderChanges, { state: 'here' }>;
type Hub = Request | NoHub | null;
const isRequest = (hub: Hub | undefined): hub is Request => Boolean(hub) && 'number' in hub!;

interface BranchLineProps {
  chatId: string;
  /** The agent of this chat can write the words of a pull request. */
  canWrite: boolean;
  changes: Here;
  wayOf: (what: string, query?: Record<string, string | number | undefined>) => string;
  onStop: (stop: Stop | null) => void;
  /** Opens the box to commit just these files; `then` once that is done. */
  onCommit: (files: string[], then: () => void) => void;
  /** Files of the folder that are not committed, whoever changed them. */
  uncommitted: number;
  /** Opens the page of a pull request. */
  onPull: (number: number) => void;
  /** Something was done, and the list may be another one. */
  onDone: (said?: string) => void;
}

/** The branch this folder is on, how it stands to its server, and its request there. */
export function BranchLine({ chatId, canWrite, changes, uncommitted, wayOf, onStop, onCommit, onPull, onDone }: BranchLineProps) {
  const { branch, remote, head } = changes;
  const [branches, setBranches] = useState<Branch[] | null>(null);
  const [isNaming, setNaming] = useState(false);
  const [inTheWay, setInTheWay] = useState<{ ref: string; files: string[] } | null>(null);
  const [isOver, setOver] = useState(false);
  const [isAsking, setAsking] = useState(false);
  const [isBringing, setBringing] = useState(false);
  const [hub, askHub] = useRequest(branch, wayOf);
  const isAway = useLineState().is === 'away';

  const post = <T,>(what: string, body: unknown = {}) => askCore<T>(wayOf(what), { method: 'POST', body });
  const trying = async (work: () => Promise<Trouble | null | void>, said?: string | (() => string | undefined), waysOn: (stop: Stop) => Stop = (stop) => stop) => {
    onStop(null);
    try {
      const trouble = await work();
      // What came before cannot be taken back now, and its bar would lie over what is asked here. Where nothing was done it still can.
      if (trouble) onStop(troubleOf(trouble));
      else dropAll();
      onDone(trouble ? undefined : typeof said === 'function' ? said() : said);
    } catch (error) {
      onStop(waysOn(stopOf(error)));
    }
    askHub();
  };
  const fetchAll = () => trying(async () => {
    const answer = await post<Fetched>('fetch');
    return answer.state === 'failed' ? answer.trouble : null;
  }, t('change.fetched'));
  const pull = (aside = false): Promise<void> => trying(async () => {
    const answer = await post<Pulled>('pull', { aside });
    if (answer.state === 'failed') return answer.trouble;
    if (answer.state === 'gone') return { why: 'no-server', said: '' };
  }, undefined, (stop) => (stop.files && !aside ? { ...stop, ways: [{ label: t('change.commitThenPull'), onPress: () => onCommit(stop.files!, () => void pull()) }, { label: t('change.asideThenPull'), onPress: () => void pull(true) }] } : stop));
  // Of the branch it was cut from; on that branch itself there is nothing to bring.
  const base = changes.defaultBase !== `refs/heads/${branch}` ? changes.defaultBase : null;
  const names = { base: base?.replace(/^refs\/(?:heads|remotes)\//, '') ?? '', branch: branch ?? '' };
  const late = base && branch && !changes.busy ? (changes.behindBase ?? 0) : 0;
  const bringIn = (aside = false): Promise<void> => {
    let isDone = false;
    return trying(async () => {
      const answer = await post<Pulled>('bring-in', { ref: base, aside });
      setBringing(false);
      isDone = answer.state === 'done';
    // One that stopped half way says so above the files, with what can be done.
    }, () => (isDone ? t('change.broughtIn', names) : undefined), (stop) => (stop.files && !aside ? { ...stop, ways: [{ label: t('change.commitThenBring'), onPress: () => onCommit(stop.files!, () => void bringIn()) }, { label: t('change.asideThenBring'), onPress: () => void bringIn(true) }] } : stop));
  };
  const push = () => trying(async () => {
    const answer = await post<Pushed>('push');
    return answer.state === 'refused' ? answer.trouble : null;
  }, t('change.pushed'));
  const pushOver = () => trying(async () => {
    if (remote?.state !== 'published') return;
    const answer = await post<Pushed>('push-over', { branch, mine: head, theirs: remote.theirs });
    return answer.state === 'refused' ? answer.trouble : null;
  }, t('change.pushed'));
  const switchTo = (ref: string, aside = false) => trying(async () => {
    const answer = await post<Switched>('branches/switch', { ref, aside });
    setInTheWay(answer.state === 'in-the-way' ? { ref, files: answer.files } : null);
  });
  const reading = useRef<string | null>(null);
  const readBranches = () => {
    const way = wayOf('branches');
    // A press gives the focus too, and asks once.
    if (reading.current === way) return;
    reading.current = way;
    askCore<{ branches: Branch[] }>(way)
      .then(({ branches: all }) => { if (reading.current === way) setBranches(all); }, (error) => { if (reading.current === way) onStop(stopOf(error)); })
      .finally(() => { if (reading.current === way) reading.current = null; });
  };

  const ahead = remote?.state === 'published' ? remote.ahead : 0;
  const behind = remote?.state === 'published' ? remote.behind : 0;
  const isUnpublished = remote?.state === 'unpublished' || remote?.state === 'gone';
  const canPush = head !== null && (ahead > 0 || isUnpublished);
  const items: (MenuItem | 'line')[] = [
    { label: t('change.newBranch'), onPress: () => setNaming(true) },
    ...(remote && remote.state !== 'no-server' ? [{ label: t('change.fetch'), onPress: () => void fetchAll() }] : []),
    ...(ahead > 0 && behind > 0 ? [{ label: t('change.pushOver'), danger: true, onPress: () => setOver(true) }] : []),
    'line',
    ...(branches ?? []).map((one): MenuItem => ({ label: one.name, on: one.remote === null && one.name === branch, fact: one.remote ?? (one.folder && one.folder !== changes.top ? t('change.elsewhere') : undefined), onPress: () => void (one.name === branch && !one.remote ? undefined : switchTo(one.ref)) })),
  ];
  return (
    <div className="branch-line">
      {inTheWay && (
        <div className="in-the-way" role="alert">
          <p>{t('change.inTheWay', { count: inTheWay.files.length, files: `${inTheWay.files.slice(0, 3).join(', ')}${inTheWay.files.length > 3 ? '…' : ''}` })}</p>
          <Button label={t('change.putAside')} onPress={() => switchTo(inTheWay.ref, true)} />
          <Button kind="bare" label={t('panel.no')} onPress={() => setInTheWay(null)} />
        </div>
      )}
      {late > 0 && (
        <div className="late" role={isBringing ? 'group' : undefined} aria-label={isBringing ? t('change.bringIn') : undefined}>
          <p>{isBringing ? t('change.bringInWhat', { count: late, ...names }) : t('change.behindBase', { count: late, base: names.base })}</p>
          {isBringing
            ? <><Button label={t('change.bringInNow', { base: names.base })} off={isAway} onPress={() => bringIn()} /><Button kind="bare" label={t('panel.no')} onPress={() => setBringing(false)} /></>
            : <Button kind="bare" label={t('change.bringIn')} onPress={() => setBringing(true)} />}
        </div>
      )}
      {isAsking && branch && head && <NewRequest key={wayOf('request', { branch })} branch={branch} head={head} into={changes.defaultBase} uncommitted={uncommitted} isPushed={!canPush} wayOf={wayOf} onPropose={canWrite ? (into, signal) => askCore<PullWords>(wayOf('pull/words'), { method: 'POST', body: { chat: chatId, into }, signal }) : undefined} onClose={() => setAsking(false)} onMake={(order) => trying(async () => {
        const answer = await post<Made>('request', { ...order, branch, commit: head });
        if (answer.state === 'refused') return answer.trouble;
        setAsking(false);
        if (answer.address) window.open(answer.address, '_blank', 'noopener,noreferrer');
      })} />}
      {isRequest(hub) && <RequestLine chatId={chatId} request={hub} wayOf={wayOf} onPull={onPull} onTry={trying} onMerge={(way) => trying(async () => {
        const answer = await post<Merged>('request/merge', { number: hub.number, commit: hub.commit, way, whenReady: hub.checks.some(({ state }) => state === 'running') });
        if (answer.state === 'refused') return { why: 'rules', said: answer.said };
      })} />}
      <div className="now">
        {isNaming ? (
          <BranchName onDone={(name) => {
            setNaming(false);
            if (name) void trying(async () => void (await post('branches', { name })));
          }} />
        ) : (
          <span onPointerDown={readBranches} onFocus={readBranches}>
            <Menu find={(branches?.length ?? 0) > 10} button={<Button kind="bare" icon={GitBranch} label={branch ?? t('change.noBranchShort')} opens />} items={items} />
          </span>
        )}
        <span className="stands">{facts(ahead > 0 && t('change.ahead', { count: ahead }), behind > 0 && t('change.behind', { count: behind }), isUnpublished && t('change.unpublished'))}</span>
        {behind > 0 && <Button label={t('change.pull')} off={isAway} onPress={() => pull()} />}
        {canPush && behind === 0 && <Button label={t('change.push')} off={isAway} onPress={push} />}
        {!isAsking && (remote?.state === 'published' || isUnpublished) && head !== null && hub === null && `refs/heads/${branch}` !== changes.defaultBase && <Button icon={GitPullRequest} label={t('change.newRequest')} off={isAway} onPress={() => setAsking(true)} />}
      </div>
      <Dialog name={t('change.overAsk', { branch: branch ?? '' })} open={isOver} onClose={() => setOver(false)} answers={<><Button label={t('panel.no')} onPress={() => setOver(false)} /><Button label={t('change.overNow')} onPress={() => { setOver(false); return pushOver(); }} /></>}>
        <p>{t('change.overWhy', { count: behind, commit: remote?.state === 'published' ? remote.theirs.slice(0, 8) : '' })}</p>
      </Dialog>
    </div>
  );
}

/** The request of the branch: asked for as long as somebody looks, once a minute, and by nobody where there is no GitHub. */
function useRequest(branch: string | null, wayOf: BranchLineProps['wayOf']): [Hub | undefined, () => void] {
  const [hub, setHub] = useState<{ of: string; answer: Hub }>();
  const turn = useRef(0);
  const ask = useCallback((again = false) => {
    if (branch === null) return;
    const mine = ++turn.current;
    askCore<{ request: Hub }>(wayOf('request', { branch, again: again ? 1 : undefined })).then(({ request }) => {
      if (turn.current === mine) setHub({ of: branch, answer: request });
    }, () => {});
  }, [branch, wayOf]);
  const isOnScreen = useOnScreen();
  useEffect(() => {
    if (!isOnScreen) return;
    ask();
    const timer = setInterval(() => document.visibilityState === 'visible' && ask(), 60_000);
    return () => clearInterval(timer);
  }, [ask, isOnScreen]);
  return [hub?.of === branch ? hub.answer : undefined, () => ask(true)];
}

const marks = { running: 'working', passing: 'passed', failing: 'failed', skipped: 'unchecked' } as const;

interface RequestLineProps extends Pick<BranchLineProps, 'chatId' | 'wayOf' | 'onPull'> {
  request: Request;
  onTry: (work: () => Promise<Trouble | null | void>, said?: string) => Promise<void>;
  onMerge: (way: Way) => Promise<void>;
}

function RequestLine({ chatId, request, wayOf, onPull, onTry, onMerge }: RequestLineProps) {
  const { number, title, state, draft, checks, address, review, mergeable, whenReady } = request;
  const [ways, setWays] = useState<Way[]>([]);
  useEffect(() => {
    if (state !== 'open') return;
    askCore<{ ways?: Way[] }>(wayOf('request/ways')).then(({ ways: all }) => setWays(all ?? []), () => {});
  }, [state, wayOf]);
  const [watch, setWatch] = useState<PullWatch | null>(null);
  // With each look at the request, for it may have ended by itself, or have used one of its rounds.
  useEffect(() => void askCore<{ watch: PullWatch | null }>(wayOf('pull/watch', { chat: chatId })).then((answer) => setWatch(answer.watch), () => {}), [request, chatId, wayOf]);
  const isWatched = watch?.number === number;
  const give = (check?: string) => onTry(async () => {
    const done = await askCore<{ state: 'given' } | NoHub>(wayOf('pull/give'), { method: 'POST', body: { chat: chatId, number, what: 'checks', check } });
    if (done.state !== 'given') return { why: 'other', said: said(saidOfHub(done)) };
  }, t('pull.given'));
  const setWatched = (on: boolean) => onTry(async () => setWatch((await askCore<{ watch: PullWatch | null }>(wayOf('pull/watch'), { method: 'POST', body: { chat: chatId, number, on } })).watch));

  const openOut = (where: string | null) => void (where && window.open(where, '_blank', 'noopener,noreferrer'));
  const count = (which: string) => checks.filter((one) => one.state === which).length;
  const [failing, running, passing] = [count('failing'), count('running'), count('passing')];
  const mark = state === 'merged' ? 'done' : failing > 0 ? 'failed' : running > 0 ? 'working' : passing > 0 ? 'passed' : 'unchecked';
  const words = [
    state === 'merged' ? t('change.request.merged') : state === 'closed' ? t('change.request.closed') : draft ? t('change.request.draft') : null,
    failing > 0 ? t('change.request.failing', { count: failing }) : running > 0 ? t('change.request.running', { count: running }) : passing > 0 ? t('change.request.passing', { count: passing }) : null,
    review && t(`change.request.${review}`), state === 'open' && mergeable === false ? t('change.request.conflicts') : null, whenReady ? t('change.request.whenReady') : null,
    isWatched ? t('pull.watched', { count: watch.left }) : null,
  ].filter(Boolean);
  const items: (MenuItem | 'line')[] = [
    { label: t('change.request.open'), icon: ExternalLink, onPress: () => openOut(address) },
    { label: t('pull.read'), icon: GitPullRequest, onPress: () => onPull(number) },
    ...(state === 'open' ? [{ label: t('pull.watch'), about: t('pull.watchNote'), on: isWatched, onPress: () => void setWatched(!isWatched) }] : []),
    'line',
    ...checks.map((one): MenuItem => ({
      label: one.name, icon: <Mark state={marks[one.state]} label={t(`change.check.${one.state}`)} />, fact: t(`change.check.${one.state}`),
      ...(one.state === 'failing' ? { items: [{ label: t('pull.give'), icon: Bot, onPress: () => void give(one.name) }, ...(one.address ? [{ label: t('pull.openCheck'), icon: ExternalLink, onPress: () => openOut(one.address) }] : [])] } : { onPress: () => openOut(one.address) }),
    })),
  ];
  return (
    <div className="request">
      <Mark state={mark} />
      <Menu button={<Button kind="bare" label={`#${number} ${title}`} opens />} items={items} />
      <span className="stands">{words.join(', ')}</span>
      {state === 'open' && failing > 0 && !isWatched && <Button label={t('pull.give')} hint={t('pull.giveHint')} onPress={() => give()} />}
      {state === 'open' && !draft && !whenReady && failing === 0 && ways.length > 0 && mergeable !== false && (
        <Menu button={<Button label={t(running > 0 ? 'change.request.mergeWhenReady' : 'change.request.merge')} opens />} items={ways.map((way) => ({ label: t(`change.way.${way}`), onPress: () => void onMerge(way) }))} />
      )}
      {state === 'merged' && <Check aria-hidden />}
    </div>
  );
}

/** What was typed stays as long as the page: a request that could not be made is not written twice. By the address asked for: other projects have a branch of that name too. */
const drafts = new Map<string, { title: string; text: string; draft: boolean }>();

interface NewRequestProps extends Pick<BranchLineProps, 'wayOf' | 'uncommitted'> {
  branch: string;
  head: string;
  /** The branch it goes into, by its full name, unless another one is chosen. */
  into: string | null;
  isPushed: boolean;
  onPropose?: ((into: string, stop: AbortSignal) => Promise<PullWords>) | undefined;
  onMake: (order: { into: string; title: string; text: string; draft: boolean }) => Promise<void>;
  onClose: () => void;
}

function NewRequest({ branch, head, into: usual, uncommitted, isPushed, wayOf, onPropose, onMake, onClose }: NewRequestProps) {
  const its = wayOf('request', { branch });
  const [order, setOrder] = useState(() => drafts.get(its) ?? { title: '', text: '', draft: false });
  const change = (part: Partial<typeof order>) => {
    const next = { ...order, ...part };
    drafts.set(its, next);
    setOrder(next);
  };
  const [into, setInto] = useState(usual);
  // It goes into a branch of the server.
  const [others, setOthers] = useState<Branch[]>([]);
  useEffect(() => void askCore<{ branches: Branch[] }>(wayOf('branches')).then(({ branches }) => setOthers(branches.filter(({ remote, name }) => remote !== null && name !== branch)), () => {}), [branch, wayOf]);
  // The form of the project stands there until something else is written.
  const [form, setForm] = useState('');
  useEffect(() => {
    if (drafts.has(its)) return;
    askCore<{ form: string | null }>(wayOf('pull/form')).then(({ form: text }) => {
      if (!text || drafts.has(its)) return;
      setForm(text);
      setOrder((now) => ({ ...now, text }));
    }, () => {});
  }, [its, wayOf]);
  const { button, trouble, stop } = useProposal<PullWords>({ of: `${branch}\n${head}\n${into}`, ask: onPropose && into ? (signal) => onPropose(into, signal) : undefined, now: order, isOwn: order.title.trim() !== '' || (order.text.trim() !== '' && order.text !== form), put: ({ title, text }) => change({ title, text }), hint: 'pull.proposeHint', replaced: 'pull.proposed' });
  const base = into?.replace(/^refs\/(?:heads|remotes\/[^/]+)\//, '') ?? 'main';
  return (
    <section className="new-request" aria-label={t('change.newRequest')} data-commit={head}>
      <Field label={t('change.requestTitle')} value={order.title} onChange={(title) => change({ title })} />
      <textarea rows={3} value={order.text} aria-label={t('change.requestText')} placeholder={t('change.requestText')} onChange={(event) => change({ text: event.target.value })} />
      {trouble && <p role="alert">{trouble}</p>}
      {others.length > 0 && (
        <Menu
          button={<Button kind="bare" icon={GitBranch} label={t('change.intoBranch', { branch: base })} opens />} find={others.length > 10}
          items={others.map((one) => ({ label: one.name, on: one.name === base, onPress: () => setInto(one.ref) }))}
        />
      )}
      <Switch label={t('change.request.draft')} on={order.draft} onChange={(draft) => change({ draft })} />
      {!isPushed && <p>{t('change.pushedFirst')}</p>}
      {uncommitted > 0 && <p>{t('change.notInRequest', { count: uncommitted })}</p>}
      <div>
        <Button label={t('change.makeRequest', { into: base })} off={!order.title.trim()} onPress={() => { stop(); return onMake({ ...order, title: order.title.trim(), into: base }); }} />
        <Button kind="bare" label={t('panel.no')} onPress={onClose} />
        {button}
      </div>
    </section>
  );
}
