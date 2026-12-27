import { ExternalLink, FolderPlus } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { FileDiff, NoHub } from '../../protocol/git.ts';
import { saidOfHub, type Pull, type PullRead, type Reviewed, type Verdict } from '../../protocol/pulls.ts';
import { useDevice } from '../frame/device.ts';
import { useKept } from '../frame/kept.ts';
import { go } from '../frame/place.ts';
import { tell } from '../list/way-back.ts';
import { askCore } from '../panels/ask-core.ts';
import { About, Back, Head, Nothing } from '../panels/head.tsx';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import type { BranchName } from '../start/new-chat.tsx';
import { facts, moment, said, t } from '../words/words.ts';
import { useAnswer } from './answer.ts';
import { useFolderChanges } from './changes-here.ts';
import type { OneFile } from './diff-list.tsx';
import { createDiffs } from './diffs.ts';
import type { MoreProps } from './more.tsx';
import { ReadFiles } from './read-files.tsx';
import { setMessage, setRemarks, useMessage, useRemarks } from './remarks.ts';
import { stopOf } from './stuck.ts';
import { useIsWide } from './wide.ts';
import './page.css';
import './history.css';
import './pull-page.css';

/** Somebody's pull request: its words, what is said of it, and what it changes, with remarks that are sent as one review. */
export function PullPage({ of, wayOf, onView, number }: MoreProps & { number: number }) {
  const { answer, error, again } = useAnswer<PullRead>(of, wayOf('pull', { number }), { watched: false });
  const pull = answer?.state === 'pull' ? answer.pull : null;
  const [isWide, page] = useIsWide(900);
  return (
    <div className="panel-page changes-page commit-page pull-page" ref={page}>
      <Head>
        <Back name={pull ? `#${number} ${pull.title}` : `#${number}`} hint={t('frame.back')} onBack={() => onView({ is: 'pulls' })} />
        <About>{pull && t('file.count', { count: pull.files.length })}</About>
        {pull && <Button kind="bare" icon={ExternalLink} hint={t('change.request.open')} onPress={() => void window.open(pull.address, '_blank', 'noopener,noreferrer')} />}
      </Head>
      {error && <Nothing name={t('pull.cannotAsk')} act={<Button label={t('state.tryAgain')} onPress={again} />}>{stopOf(error).text}</Nothing>}
      {answer && answer.state !== 'pull' && <Nothing name={t('pull.cannotAsk')} act={<Button label={t('state.tryAgain')} onPress={again} />}>{said(saidOfHub(answer))}</Nothing>}
      {!answer && !error && <div className="on-its-way" role="status"><Nothing name={t('change.reading')} /></div>}
      {pull && <Read pull={pull} of={of} wayOf={wayOf} isWide={isWide} onSent={again} />}
    </div>
  );
}

function Read({ pull, of: { projectId, chatId }, wayOf, isWide, onSent }: Pick<MoreProps, 'of' | 'wayOf'> & { pull: Pull; isWide: boolean; onSent: () => Promise<void> }) {
  const { number, author, at, into, branch, text, remarks, from, commit } = pull;
  // The remarks belong to the lines of this commit: with a newer one the lines are others.
  const id = `pull ${projectId} ${number} ${commit}`;
  const changes = useFolderChanges({ projectId, chatId }).changes;
  const files = useMemo(() => pull.files.map((file): OneFile => ({ ...file, conflict: false, mark: commit })), [pull, commit]);
  const diffs = useMemo(() => createDiffs({
    async diff(path, was) {
      const { files: [file], end } = await askCore<{ files: FileDiff[]; end: number | null }>(wayOf('diff', { path, from: was ?? undefined, base: from, to: commit }));
      return { file: file ?? null, end };
    },
    lines: async (path, first, last) => (await askCore<{ lines: string[] }>(wayOf('lines', { path, commit, first, last }))).lines,
  }), [wayOf, from, commit]);
  const pictureOf = useCallback((file: OneFile, side: 'old' | 'new') => wayOf('picture', { path: file.path, from: file.from ?? undefined, side, base: from, to: commit }), [wayOf, from, commit]);
  const goTo = useRef<(path: string) => void>(() => {});
  const [, setWhere] = useDevice<'project' | 'own' | 'there'>('where', 'project');
  const [, setPicked] = useKept<BranchName | null>(`new from ${projectId}`, null);
  const openApart = () => {
    setWhere('own');
    setPicked({ ref: `refs/pull/${number}/head`, name: `#${number} ${pull.title}`, remote: null, at, folder: null });
    go({ view: 'new', projectId });
  };
  const [trouble, setTrouble] = useState('');
  const give = async () => {
    setTrouble('');
    try {
      const done = await askCore<{ state: 'given' } | NoHub>(wayOf('pull/give'), { method: 'POST', body: { chat: chatId, number, what: 'remarks' } });
      if (done.state === 'given') tell(() => t('pull.given'));
      else setTrouble(said(saidOfHub(done)));
    } catch (error) {
      setTrouble(stopOf(error).text);
    }
  };
  return (
    <>
      <div className="pull-about">
        <p className="commit-facts">{facts(`\u2068${author}\u2069`, moment(at), `\u2068${branch}\u2069 → \u2068${into}\u2069`)}</p>
        <Button icon={FolderPlus} label={t('pull.openApart')} onPress={openApart} />
        {text.trim() && <p className="commit-words wrote"><bdi>{text}</bdi></p>}
        {remarks.length > 0 && (
          <section className="pull-remarks" aria-label={t('pull.remarks')}>
            <h3>{t('pull.remarks')}</h3>
            <Button label={t('pull.giveRemarks', { count: remarks.length })} onPress={give} />
            <ul>
              {remarks.map(({ path, line, said: all }, index) => (
                <li key={index}>
                  {path === null ? <span>{t('pull.aboutAll')}</span> : <button type="button" onClick={() => goTo.current(path)}><bdi>{path}{line !== null && `:${line}`}</bdi></button>}
                  {all.map((one, at) => <p key={at} className="wrote"><small><bdi>{one.author}</bdi>, {moment(one.at)}</small><bdi>{one.text}</bdi></p>)}
                </li>
              ))}
            </ul>
          </section>
        )}
        {trouble && <p role="alert">{trouble}</p>}
      </div>
      <ReadFiles of={{ projectId, chatId }} id={id} files={files} diffs={diffs} top={changes?.state === 'here' ? changes.top : ''} within={changes?.state === 'here' ? changes.within : ''} isWide={isWide} pictureOf={pictureOf} heading={t('pull.inPull', { number })} goTo={goTo} />
      <Review id={id} pull={pull} wayOf={wayOf} onSent={onSent} />
    </>
  );
}

const verdicts: Verdict[] = ['comment', 'approve', 'changes'];

/** All remarks at once, with what one thinks of the whole. */
function Review({ id, pull: { number, from, commit, files }, wayOf, onSent }: { id: string; pull: Pull; wayOf: MoreProps['wayOf']; onSent: () => Promise<void> }) {
  const remarks = useRemarks(id).filter((one) => one.text.trim());
  const text = useMessage(id);
  // Until then the room is for reading.
  const [isOpen, setOpen] = useKept(`review ${id}`, false);
  const [verdict, setVerdict] = useState<Verdict>('comment');
  const [trouble, setTrouble] = useState('');
  const canSend = verdict === 'approve' || text.trim() !== '' || (verdict === 'comment' && remarks.length > 0);
  async function send(): Promise<void> {
    setTrouble('');
    try {
      const done = await askCore<Reviewed | NoHub>(wayOf('pull/review'), {
        method: 'POST',
        body: { number, from, commit, verdict, text: text.trim(), remarks: remarks.map(({ path, side, first, last, text: words }) => ({ path, from: files.find((file) => file.path === path)?.from ?? undefined, side, first, last, text: words })) },
      });
      if (done.state !== 'sent') return setTrouble(done.state === 'refused' ? done.said : said(saidOfHub(done)));
      setRemarks(id, () => []);
      setMessage(id, '');
      setOpen(false);
      tell(() => t('pull.sent'));
      await onSent();
    } catch (error) {
      setTrouble(stopOf(error).text);
    }
  }
  if (!isOpen) {
    return (
      <div className="all-remarks">
        <span>{remarks.length > 0 && t('change.remarks', { count: remarks.length })}</span>
        <Button label={t('pull.write')} onPress={() => setOpen(true)} />
      </div>
    );
  }
  return (
    <section className="pull-review" aria-label={t('pull.review')}>
      <textarea rows={2} autoFocus={!matchMedia('(pointer: coarse)').matches} value={text} aria-label={t('pull.reviewText')} placeholder={t('pull.reviewText')} onChange={(event) => setMessage(id, event.target.value)} />
      {trouble && <p role="alert">{trouble}</p>}
      <div>
        <Choice name={t('pull.verdict.name')} value={verdict} onChange={setVerdict} options={verdicts.map((value) => ({ value, label: t(`pull.verdict.${value}`) }))} />
        <span>
          <Button kind="main" label={remarks.length > 0 ? t('pull.sendWith', { count: remarks.length }) : t('pull.send')} off={!canSend} onPress={send} />
          <Button kind="bare" label={t('panel.no')} onPress={() => setOpen(false)} />
        </span>
      </div>
    </section>
  );
}
