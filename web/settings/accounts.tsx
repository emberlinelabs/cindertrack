import { Ellipsis, LogOut, Pencil, RotateCw, Trash2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { z } from 'zod';
import { AccountMadeSchema, ownAccount, payerOf, type Account } from '../../protocol/accounts.ts';
import type { Agent } from '../../protocol/services.ts';
import { accountsIn, accountWord } from '../chat/models.ts';
import { useMeters } from '../chat/asked.ts';
import { answersChanged } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Field } from '../parts/field.tsx';
import { Logo } from '../parts/logo.tsx';
import { Menu } from '../parts/menu.tsx';
import { lookAgain, useTerminalHere } from '../start/agent-sign-in.tsx';
import { facts, share, t } from '../words/words.ts';
import { Form, Line, Part, useAttempt } from './pieces.tsx';

const post = async (where: string, body?: unknown, method: 'POST' | 'DELETE' = 'POST') => {
  await ask(z.unknown(), where, { method, body });
  answersChanged(['agents', 'plan']);
};

/** With which of several accounts new chats begin: for all projects, or for `project` alone. Not there while there is only one. */
export function AccountLine({ agent, project }: { agent: Agent; project?: string }): ReactNode {
  const { id, label, start, chosen } = agent;
  const accounts = accountsIn(agent);
  const { trouble, attempt } = useAttempt();
  const now = accounts.find((one) => one.id === (start.account ?? ownAccount));
  if (!now) return null;
  const own = project !== undefined && accounts.some((one) => one.id === chosen.project?.account);
  const keep = (account: string | null) => attempt(() => post(`/api/agents/${encodeURIComponent(id)}/start`, { account, project }));
  return (
    <>
      <Line lead={project !== undefined && <Logo of={id} />} name={project === undefined ? t('settings.agent.account') : label} note={own && t('settings.source.own')}>
        <Menu
          button={<Button opens label={accountWord(now)} />}
          items={[
            ...(own ? [{ label: t('settings.asAll'), on: false, onPress: () => keep(null) }, 'line' as const] : []),
            ...accounts.map((one) => ({ label: accountWord(one), fact: one.account ?? undefined, on: one.id === now.id, onPress: () => keep(one.id) })),
          ]}
        />
      </Line>
      {trouble}
    </>
  );
}

/** One of several accounts: as whom it is signed in, how much of its week is used, and what can be done with it. */
function Row({ agent, account, onRename, onSignIn, onSignOut, onRemove }: { agent: Agent; account: Account; onRename(): void; onSignIn(): void; /** Not there: it cannot be signed out from here. */ onSignOut?: (() => void) | undefined; onRemove(): void }) {
  const week = useMeters(payerOf(agent.id, account.id), '').filter(({ span }) => span === 'week').reduce<number | null>((most, { share: used }) => Math.max(most ?? 0, used), null);
  const isOwn = account.id === ownAccount;
  const name = accountWord(account);
  return (
    <Line name={<bdi>{name}</bdi>} note={account.signedIn === false ? t('settings.work.notSignedIn') : facts(account.account, week !== null && t('box.weekUsed', { share: share(week) }))}>
      {account.signedIn === false && <Button label={t('frame.signInAgent')} onPress={onSignIn} />}
      <Menu
        button={<Button kind="bare" icon={Ellipsis} hint={t('settings.agent.accounts.menu', { name })} />}
        items={[
          { label: t('settings.people.rename'), icon: Pencil, onPress: onRename },
          { label: t('box.lookAgain'), icon: RotateCw, onPress: () => lookAgain(agent.id) },
          'line',
          ...(isOwn ? (onSignOut && account.signedIn !== false ? [{ label: t('settings.agent.signOut'), icon: LogOut, onPress: onSignOut }] : []) : [{ label: t('settings.agent.accounts.remove'), icon: Trash2, danger: true, onPress: onRemove }]),
        ]}
      />
    </Line>
  );
}

/**
 * The accounts of a person with an agent that can have several. While there is one, its page is as that of any other agent (`children`), and this only offers another.
 * `foot`: what holds for all of them.
 */
export function AccountsPart({ agent, onSignOut, foot, children }: { agent: Agent; onSignOut?: (() => void) | undefined; foot: ReactNode; children: ReactNode }): ReactNode {
  const { id, label } = agent;
  const accounts = accountsIn(agent);
  /** What the form is for: another account, or the one that gets another name. */
  const [form, setForm] = useState<{ of: Account | null; name: string } | null>(null);
  const [signing, setSigning] = useState<string | null>(null);
  const [leaves, setLeaves] = useState<Account | null>(null);
  const { trouble, attempt } = useAttempt();
  const { open, leave, terminal, trouble: refused } = useTerminalHere({ says: t('frame.signInRuns', { agent: label }), look: () => lookAgain(id), foot: <Button kind="bare" label={t('frame.leaveIt')} onPress={() => leave()} />, onLeft: () => setSigning(null) });
  const isIn = accounts.some((one) => one.id === signing && one.signedIn === true);
  useEffect(() => { if (isIn) leave(); }, [isIn]);

  const signIn = async (account: string) => { if (await open(`/api/agents/${encodeURIComponent(id)}/sign-in`, { account })) setSigning(account); };
  async function keep(): Promise<void> {
    const { of, name } = form!;
    if (of) await post(`/api/agents/${encodeURIComponent(id)}/accounts/${of.id}`, { name: name.trim() });
    else {
      const { id: made } = await ask(AccountMadeSchema, `/api/agents/${encodeURIComponent(id)}/accounts`, { method: 'POST', body: { name: name.trim() } });
      answersChanged(['agents', 'plan']);
      void signIn(made);
    }
    setForm(null);
  }
  return (
    <Part
      name={t('settings.agent.account')} note={accounts.length > 0 && t('settings.agent.accounts.note')} onAdd={() => setForm({ of: null, name: '' })}
      form={form && (
        <Form key={form.of?.id ?? ''} act={form.of ? t('settings.devices.rename') : t('settings.agent.accounts.signIn')} off={!form.name.trim()} onDo={keep} onLeave={() => setForm(null)}>
          <Field look="row" label={t('settings.agent.label')} note={form.of ? undefined : t('settings.agent.accounts.folder')} value={form.name} onChange={(name) => setForm({ ...form, name })} />
        </Form>
      )}
    >
      {accounts.length === 0 ? children : accounts.map((one) => (
        <Row key={one.id} agent={agent} account={one} onRename={() => setForm({ of: one, name: one.name ?? '' })} onSignIn={() => void signIn(one.id)} onSignOut={onSignOut} onRemove={() => setLeaves(one)} />
      ))}
      {terminal}
      {foot}
      {trouble}
      {refused}
      <Dialog
        name={t('settings.agent.accounts.removeAsk', { name: leaves ? accountWord(leaves) : '' })} open={leaves !== null} onClose={() => setLeaves(null)}
        answers={<><Button label={t('desk.cancel')} onPress={() => setLeaves(null)} /><Button label={t('settings.env.removeIt')} onPress={async () => { const { id: gone } = leaves!; setLeaves(null); if (signing === gone) leave(); await attempt(() => post(`/api/agents/${encodeURIComponent(id)}/accounts/${gone}`, undefined, 'DELETE')); }} /></>}
      >
        <p>{t('settings.agent.accounts.removeWhat')}</p>
      </Dialog>
    </Part>
  );
}
