import { useState, type FocusEvent } from 'react';
import { CreditsSchema, type Credits, type CreditsWish } from '../../protocol/credits.ts';
import { ask } from '../live/ask.ts';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { Button } from '../parts/button.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Field } from '../parts/field.tsx';
import { Menu } from '../parts/menu.tsx';
import { MomentField } from '../parts/moment-field.tsx';
import { Notice } from '../parts/notice.tsx';
import { creditsAt, moneyOf } from '../stats/numbers.ts';
import { facts, t } from '../words/words.ts';
import { Line, Part, TextLine, useAttempt } from './pieces.tsx';

/** A comma is a point to some; null: that is no amount. */
const amountIn = (text: string): number | null => {
  const amount = Number(text.replace(',', '.'));
  return text !== '' && amount > 0 ? amount : null;
};
const written = (amount: number | null): string => (amount === null ? '' : String(amount));

/** What happens when the plan of this agent is used up: its chats can go on by a key of the person's, up to a bound. */
export function CreditsPart({ agent }: { agent: string }) {
  const where = creditsAt(agent);
  const { value } = useAnswer(CreditsSchema, where);
  const { trouble, attempt } = useAttempt();
  /** They want it to go on by itself, and have not said yet how much it may spend. */
  const [wantsBound, setWantsBound] = useState(false);
  /** Whether the key is to go is asked: here only its last letters are known. */
  const [isTaking, setTaking] = useState(false);
  /** A browser tells each digit of a year, 0002 first: what is typed counts once the field is left. */
  const [day, setDay] = useState<string | null>(null);
  if (!value) return null;
  const take = (work: Promise<unknown>) => attempt(async () => putAnswer(where, await work));
  const set = (wish: Omit<CreditsWish, 'agent'>) => take(ask(CreditsSchema, '/api/credits', { method: 'POST', body: { agent, ...wish } }));
  const { how, key, bound, given, endsOn, isOver, spent, held, pages, trouble: refused } = value;

  function choose(next: Credits['how']): void {
    const lacks = next === 'self' && !bound.isOwn;
    setWantsBound(lacks);
    if (!lacks) void set({ how: next });
  }
  const shown = wantsBound ? 'self' : how;
  // A bound there always is; the size of what one was given may be left open.
  const faultOf = (name: 'bound' | 'given') => (text: string) => (amountIn(text) === null && (name === 'bound' || text !== '') ? t('settings.credits.notMoney') : undefined);
  async function keepAmount(name: 'bound' | 'given', text: string): Promise<boolean> {
    const isWhole = name === 'bound' && wantsBound;
    const isKept = await set({ [name]: amountIn(text), ...(isWhole && { how: 'self' as const }) });
    if (isKept && isWhole) setWantsBound(false);
    return isKept;
  }
  function keepDay({ target }: FocusEvent<HTMLInputElement>): void {
    // Half a day is none, and must not take away the one that stands.
    if (day !== null && !target.validity.badInput && (day || null) !== endsOn) void set({ endsOn: day || null });
    setDay(null);
  }
  const again = <Button label={t('state.tryAgain')} onPress={async () => void (await set({ again: true }))} />;

  return (
    <Part name={t('settings.credits.name')} note={<>{t('settings.credits.about')} <a className="leaf-link" href={pages.about} target="_blank" rel="noreferrer">{t('settings.credits.covers')}</a></>}>
      {key === null ? <NewKey agent={agent} page={pages.keys} onKeep={(typed) => take(ask(CreditsSchema, '/api/credits/key', { method: 'POST', body: { agent, key: typed } }))} /> : (
        <>
          {refused && <Notice level="trouble">{t(`settings.credits.${refused}`)} {again}</Notice>}
          {isOver && <Notice level="trouble">{t('settings.credits.over')}</Notice>}
          <Line name={<bdi dir="ltr">{t('settings.credits.key', { last: key })}</bdi>} note={t('settings.credits.keyNote')}>
            <Button label={t('settings.api.take')} onPress={() => setTaking(true)} />
          </Line>
          <Dialog
            name={t('settings.lose.key', { last: key })} open={isTaking} onClose={() => setTaking(false)}
            answers={<><Button label={t('settings.api.takeNo')} onPress={() => setTaking(false)} /><Button label={t('settings.api.takeYes')} onPress={async () => { setTaking(false); await take(ask(CreditsSchema, `/api/credits/key?${new URLSearchParams({ agent })}`, { method: 'DELETE' })); }} /></>}
          >
            <p>{t('settings.lose.keyWhat')}</p>
          </Dialog>
          <Line name={t('settings.credits.how')} note={t(`settings.credits.${shown}Note`)}>
            <Menu button={<Button opens label={t(`settings.credits.${shown}`)} />} items={(['never', 'ask', 'self'] as const).map((one) => ({ label: t(`settings.credits.${one}`), about: t(`settings.credits.${one}Note`), on: one === shown, onPress: () => choose(one) }))} />
          </Line>
          {wantsBound && <Notice level="info">{t('settings.credits.boundFirst')}</Notice>}
          <TextLine
            label={t('settings.credits.bound')} kind="number" unit="$" value={wantsBound ? '' : written(bound.most)} faultOf={faultOf('bound')} onKeep={(text) => keepAmount('bound', text)}
            note={facts(t('settings.credits.spent', { spent: moneyOf(spent), most: moneyOf(bound.most) }), held > 0 && t('settings.credits.held', { held: moneyOf(held) }))}
          />
          <TextLine label={t('settings.credits.given')} kind="number" unit="$" value={written(given)} faultOf={faultOf('given')} onKeep={(text) => keepAmount('given', text)} />
          <Line name={t('settings.credits.ends')} note={t('settings.credits.endsNote')}>
            <MomentField type="date" aria-label={t('settings.credits.ends')} value={day ?? endsOn ?? ''} onChange={(event) => setDay(event.target.value)} onBlur={keepDay} onPicked={async (picked) => { await set({ endsOn: picked }); setDay((now) => (now === picked ? null : now)); }} />
          </Line>
          <p className="leaf-sum"><span>{t('settings.credits.truth')} <a className="leaf-link" href={pages.bill} target="_blank" rel="noreferrer">{t('settings.credits.bill')}</a></span></p>
        </>
      )}
      {trouble}
    </Part>
  );
}

function NewKey({ agent, page, onKeep }: { agent: string; page: string; onKeep: (key: string) => Promise<boolean> }) {
  // Only here, never in the browser's store.
  const [typed, setTyped] = useState('');
  const [isTrying, setTrying] = useState(false);
  async function keep(): Promise<void> {
    if (!typed.trim() || isTrying) return;
    setTrying(true);
    await onKeep(typed.trim());
    setTrying(false);
  }
  return (
    <form className="leaf-form" key={agent} onSubmit={(event) => { event.preventDefault(); void keep(); }}>
      <Field look="row" label={t('settings.credits.field')} note={<a className="leaf-link" href={page} target="_blank" rel="noreferrer">{t('settings.credits.make')}</a>} kind="password" value={typed} onChange={setTyped} />
      <div className="leaf-acts"><Button label={t('settings.credits.try')} busy={isTrying && t('settings.credits.trying')} off={!typed.trim()} onPress={keep} /></div>
      <input type="submit" hidden />
    </form>
  );
}
