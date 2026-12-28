import { Check, Eye, EyeOff } from 'lucide-react';
import { useEffect, useId } from 'react';
import type { Look } from '../../protocol/services.ts';
import { useChatPlace } from '../chat/chat-place.tsx';
import { keep, keptNow, useKept } from '../frame/kept.ts';
import { faces, tryOn, wear, wornBy } from '../frame/look.ts';
import { tell } from '../list/way-back.ts';
import { Button } from '../parts/button.tsx';
import { list, t } from '../words/words.ts';
import { useSettings } from './ask.ts';
import { names as palettes } from './palettes.tsx';
import { names as shapes } from './shapes.tsx';
import './look-proposal.css';

/** What each part of a look is called in the settings, and what is chosen there. */
function wordsOf(look: Look): string[] {
  const size = { small: t('settings.look.small'), normal: t('settings.look.normal'), large: t('settings.look.large') };
  const font = (id: string) => faces.find((face) => face.id === id)?.name ?? (id || t('settings.look.ours'));
  const yes = (name: string, is: boolean) => (is ? name : `${name}: ${t('settings.tools.reach.off')}`);
  const of = (name: string, value: string | undefined) => (value === undefined ? [] : [`${name}: ${value}`]);
  return [
    ...of(t('settings.look.layout'), look.layout && t(`settings.look.${look.layout}`)),
    ...of(t('settings.look.colours'), look.colours && t(`settings.look.${look.colours}`)),
    ...of(t('settings.look.palette'), look.palette && palettes[look.palette]),
    ...of(t('settings.look.shape'), look.shape && shapes[look.shape]),
    ...of(t('settings.look.startScene'), look.startScene && t(`settings.startScenes.${look.startScene}.name`)),
    ...of(t('settings.look.size'), look['text-size'] && size[look['text-size']]),
    ...of(t('settings.look.talkSize'), look['talk-size'] && size[look['talk-size']]),
    ...of(t('settings.look.talkSpace'), look['talk-space'] && t(`settings.look.${look['talk-space']}`)),
    ...of(t('settings.look.talkWidth'), look['talk-width'] && t(`settings.look.${look['talk-width']}`)),
    ...of(t('settings.look.font.app'), look['font-app'] === undefined ? undefined : font(look['font-app'])),
    ...of(t('settings.look.font.talk'), look['font-talk'] === undefined ? undefined : font(look['font-talk'])),
    ...of(t('settings.look.font.code'), look['font-code'] === undefined ? undefined : font(look['font-code'])),
    ...of(t('settings.code.size'), look['code-size'] && size[look['code-size']]),
    ...(look['code-lines'] === undefined ? [] : [yes(t('settings.code.lines'), look['code-lines'])]),
    ...(look['code-wrap'] === undefined ? [] : [yes(t('settings.code.wrap'), look['code-wrap'])]),
  ];
}

const triedAs = 'look an agent suggested';

/** A look an agent suggests. Tried on it is only seen, here and now; taken it is kept like one chosen in the settings, with a way back. */
export function LookProposal({ look }: { look: Look }) {
  const { agent, chatId } = useChatPlace();
  const { answer, change } = useSettings(null);
  const own = useId();
  // One at a time: they are tried on over the same look.
  const [trying, setTrying] = useKept<string | null>(triedAs, null);
  const isTrying = trying === own;
  const values = answer?.values;
  const isWorn = values !== undefined && Object.entries(look).every(([name, value]) => values[name as keyof Look] === value);
  useEffect(() => {
    if (!isTrying || !values) return;
    tryOn(wornBy({ ...values, ...look }));
    return () => tryOn();
  }, [isTrying, values, look]);
  useEffect(() => () => { if (keptNow(triedAs, null) === own) keep(triedAs, null); }, [own]);

  async function put(set: Look): Promise<void> {
    const before = values!;
    wear(wornBy({ ...before, ...set }));
    if (!(await change({ set }))) wear(wornBy(before));
  }
  async function take(): Promise<void> {
    const was = Object.fromEntries(Object.keys(look).map((name) => [name, values![name as keyof Look]])) as Look;
    setTrying(null);
    await put(look);
    tell(() => list(wordsOf(look)), () => put(was));
  }
  return (
    <section className="look-proposal" aria-label={t('look.wish', { agent })}>
      <p><span>{t('look.wish', { agent })}</span><small>{wordsOf(look).join(' · ')}</small></p>
      {isWorn ? (
        <span className="is-worn"><Check aria-hidden />{t('look.taken')}</span>
      ) : chatId && values && (
        <div>
          <Button icon={isTrying ? EyeOff : Eye} label={t(isTrying ? 'look.end' : 'look.try')} on={isTrying} onPress={() => setTrying(isTrying ? null : own)} />
          <Button label={t('look.take')} onPress={take} />
        </div>
      )}
    </section>
  );
}
