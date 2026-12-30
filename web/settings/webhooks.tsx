import { Ellipsis, Pencil, Send, Trash2, Webhook as Mark } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod';
import { HookEventSchema, WebhookMadeSchema, WebhooksSchema, type Delivery, type HookEvent, type Webhook } from '../../protocol/rings.ts';
import { ask } from '../live/ask.ts';
import { useAsked } from '../live/use-asked.ts';
import { Button } from '../parts/button.tsx';
import { Code } from '../parts/code.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Field } from '../parts/field.tsx';
import { Menu } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import { Switch } from '../parts/switch.tsx';
import { facts, moment, said, t } from '../words/words.ts';
import { Form, Leaf, Line, Part, useAttempt } from './pieces.tsx';

type Draft = Omit<Webhook, 'id'> & { id: string | null };
const events = HookEventSchema.options;
const empty: Draft = { id: null, address: '', events: ['needs-you', 'ready', 'failed'], words: false, on: true };

/** Addresses that are called when something happens, and how the last calls went. */
export function Webhooks() {
  const { value, error, again } = useAsked(WebhooksSchema, '/api/webhooks');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [made, setMade] = useState<z.infer<typeof WebhookMadeSchema> | null>(null);
  const [going, setGoing] = useState<Webhook | null>(null);
  const { trouble, attempt } = useAttempt();
  const act = async (work: () => Promise<unknown>): Promise<void> => { await attempt(async () => { await work(); again(); }); };
  const post = (where: string, body?: unknown) => ask(z.unknown(), `/api/webhooks${where}`, { method: 'POST', ...(body !== undefined && { body }) });
  const save = async (one: Draft) => {
    const answer = await ask(WebhookMadeSchema, '/api/webhooks', { method: 'POST', body: one });
    if (answer.key) setMade(answer);
    setDraft(null);
    again();
  };
  const nameOf = (id: string) => value?.hooks.find((hook) => hook.id === id)?.address ?? '';
  const form = draft && <AddressForm key={draft.id} first={draft} onSave={save} onLeave={() => setDraft(null)} />;
  return (
    <Leaf name={t('settings.webhooks.name')} note={t('settings.webhooks.note')}>
      <Part
        name={t('settings.webhooks.list')} onAdd={value !== null && (() => setDraft(empty))} none={value?.hooks.length === 0 && t('settings.webhooks.none')}
        form={made?.key ? (
          <>
            <Line name={t('settings.webhooks.key')} note={t('settings.webhooks.keyNote')} />
            <Code text={made.key} />
            <div className="leaf-acts"><Button label={t('settings.api.kept')} onPress={() => setMade(null)} /></div>
          </>
        ) : draft?.id === null && form}
      >
        {error && !value && <Notice level="trouble">{t('settings.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>}
        {value?.hooks.map((hook) => (hook.id === draft?.id ? form : (
          <div key={hook.id} className="leaf-switch">
            <Switch
              label={hook.address} on={hook.on} onChange={(on) => void act(() => post('', { ...hook, on }))}
              hint={facts(...hook.events.map((one) => t(`settings.webhooks.on.${one}`)), hook.words && t('settings.webhooks.hasWords'))}
            />
            <Menu
              button={<Button kind="bare" icon={Ellipsis} hint={t('desk.more', { name: hook.address })} />}
              items={[
                { label: t('settings.webhooks.try'), icon: Send, onPress: () => act(() => post(`/${hook.id}/try`)) },
                { label: t('settings.webhooks.change'), icon: Pencil, onPress: () => setDraft(hook) },
                'line', { label: t('settings.webhooks.remove'), icon: Trash2, danger: true, onPress: () => setGoing(hook) },
              ]}
            />
          </div>
        )))}
      </Part>
      {value && value.sent.length > 0 && <Part name={t('settings.webhooks.last')}>{value.sent.map((one) => <Call key={one.id} call={one} address={nameOf(one.hook)} onAgain={() => act(() => post(`/sent/${one.id}/again`))} />)}</Part>}
      {trouble}
      <Dialog
        name={t('settings.webhooks.removeAsk', { address: going?.address ?? '' })} open={going !== null} onClose={() => setGoing(null)}
        answers={<><Button label={t('panel.no')} onPress={() => setGoing(null)} /><Button label={t('settings.webhooks.remove')} onPress={() => { const { id } = going!; setGoing(null); return act(() => ask(z.unknown(), `/api/webhooks/${id}`, { method: 'DELETE' })); }} /></>}
      >
        <p>{t('settings.webhooks.removeWhy')}</p>
      </Dialog>
    </Leaf>
  );
}

function AddressForm({ first, onSave, onLeave }: { first: Draft; onSave: (draft: Draft) => Promise<void>; onLeave: () => void }) {
  const [draft, setDraft] = useState(first);
  const has = (event: HookEvent) => draft.events.includes(event);
  return (
    <Form act={t('desk.edit.save')} off={draft.address.trim() === '' || draft.events.length === 0} onDo={() => onSave(draft)} onLeave={onLeave}>
      <Field look="row" label={t('settings.webhooks.address')} note={t('settings.webhooks.addressNote')} value={draft.address} onChange={(address) => setDraft({ ...draft, address })} />
      {events.map((event) => (
        <div key={event} className="leaf-switch"><Switch label={t(`settings.webhooks.on.${event}`)} on={has(event)} onChange={(on) => setDraft({ ...draft, events: events.filter((one) => (one === event ? on : has(one))) })} /></div>
      ))}
      <div className="leaf-switch"><Switch label={t('settings.webhooks.words')} hint={t('settings.webhooks.wordsNote')} on={draft.words} onChange={(words) => setDraft({ ...draft, words })} /></div>
    </Form>
  );
}

function Call({ call: { event, at, state, code, why, tries, next }, address, onAgain }: { call: Delivery; address: string; onAgain: () => Promise<void> }) {
  const how = state === 'sent' ? t('settings.webhooks.got', { code: String(code) }) : facts(code !== null ? t('settings.webhooks.got', { code: String(code) }) : why && said(why), next !== null && tries > 0 && t('settings.webhooks.next', { time: moment(next) }), state === 'failed' && t('settings.webhooks.over'));
  return (
    <Line lead={<Mark />} name={facts(t(`settings.webhooks.on.${event}`), moment(at))} note={<><bdi>{address}</bdi><br />{how}</>}>
      {state !== 'sent' && <Button kind="bare" label={t('settings.webhooks.again')} onPress={onAgain} />}
    </Line>
  );
}
