import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { IssueLine, IssuesFound } from '../../protocol/git.ts';
import { isUnderThumb } from '../frame/width.ts';
import { askCore, wayTo } from '../panels/ask-core.ts';
import { Seek } from '../panels/seek.tsx';
import { Row } from '../parts/row.tsx';
import { facts, moment, t } from '../words/words.ts';
import { stopOf } from './stuck.ts';
import './issues.css';

/** One who types is asked for with the word, not with each letter: every question starts `gh`. */
const pause = 300;
const words = { 'no-gh': 'noGh', 'signed-out': 'signedOut', elsewhere: 'elsewhere' } as const;

/** Over the box of a new chat: the issues of its project. The one that is pressed comes into the box, to be read before it is sent. `onPick`: only which one it is is wanted. */
export function Issues({ projectId, foot, onTake, onPick, onClose }: { projectId: string; foot?: ReactNode; onTake?: (text: string) => void; onPick?: (issue: IssueLine) => void; onClose: () => void }) {
  const place = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const wanted = text.trim();
  const [found, setFound] = useState<{ of: string; answer: IssuesFound | { state: 'broken'; said: string } } | null>(null);
  const [taking, setTaking] = useState<number | null>(null);
  const ask = (asked: string, signal?: AbortSignal) => askCore<IssuesFound>(wayTo({ projectId }, asked ? 'git/issue' : 'git/issues', asked ? { asked } : {}), { signal });
  useEffect(() => {
    const gone = new AbortController();
    const timer = setTimeout(() => ask(wanted, gone.signal).then(
      (answer) => setFound({ of: wanted, answer }),
      (error: Error) => gone.signal.aborted || setFound({ of: wanted, answer: { state: 'broken', said: stopOf(error).text } }),
    ), wanted ? pause : 0);
    return () => {
      clearTimeout(timer);
      gone.abort();
    };
  }, [projectId, wanted]);

  function leave(): void {
    place.current?.closest('form')?.querySelector('textarea')?.focus();
    onClose();
  }
  async function take(issue: IssueLine): Promise<void> {
    const { number } = issue;
    if (taking !== null) return;
    if (onPick) return (onPick(issue), leave());
    setTaking(number);
    try {
      const answer = await ask(String(number));
      if (answer.state !== 'issue') return setFound({ of: wanted, answer });
      onTake!(answer.text);
      leave();
    } catch (error) {
      setFound({ of: wanted, answer: { state: 'broken', said: stopOf(error).text } });
    } finally {
      setTaking(null);
    }
  }

  const answer = found?.answer;
  const issues = answer?.state === 'list' ? answer.issues : answer?.state === 'issue' ? [answer.issue] : [];
  const isLooking = found?.of !== wanted;
  const say = !answer ? t('change.reading')
    : answer.state === 'list' || answer.state === 'issue' ? (issues.length > 0 ? null : isLooking ? t('change.reading') : t(wanted ? 'frame.nothingFound' : 'change.issues.none'))
    : answer.state === 'failed' ? t('change.issues.failed', { why: answer.said }) : answer.state === 'broken' ? answer.said : t(`change.issues.${words[answer.state]}`);
  return (
    <div className="issues" role="group" aria-label={t('change.issues.from')} ref={place}>
      <Seek
        name={t('change.issues.find')} value={text} onChange={setText} onClose={leave} focus={!isUnderThumb()}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          // It stands in the form of the message, which Enter would send.
          event.preventDefault();
          if (!isLooking && issues[0]) void take(issues[0]);
        }}
      />
      {say && <p role="status">{say}</p>}
      {issues.length > 0 && (
        <ul aria-label={t(found!.of ? 'frame.found' : 'change.issues.mine')} aria-busy={taking !== null || undefined}>
          {issues.map((one) => (
            <li key={one.number}><Row name={one.title} under={<span>{facts(`#${one.number}`, !one.open && t('change.issues.closed'), moment(one.at), ...one.labels.map((label) => `\u2068${label}\u2069`))}</span>} onPress={() => void take(one)} /></li>
          ))}
        </ul>
      )}
      {foot}
    </div>
  );
}
