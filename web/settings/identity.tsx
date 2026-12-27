import { IdentitySchema, type Identity } from '../../protocol/identity.ts';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { useGuest } from '../live/guest.ts';
import { Button } from '../parts/button.tsx';
import { Menu } from '../parts/menu.tsx';
import { t } from '../words/words.ts';
import { Line, Part, TextLine, useAttempt } from './pieces.tsx';

const loginOf = (account: string) => (account.startsWith('github.com/') ? account.slice('github.com/'.length) : account);

/** Whose name stands under the commits of a project, and which account of `gh` works there. Not there for a folder without a repository. */
export function IdentityPart({ project }: { project: string }) {
  const where = `/api/projects/${encodeURIComponent(project)}/git/identity`;
  const { value } = useAnswer(IdentitySchema, where);
  const guest = useGuest();
  const { trouble, attempt } = useAttempt();
  if (!value) return null;
  const { accounts, account, own, gh } = value;
  const set = (wish: Partial<Record<'name' | 'email', string> & Pick<Identity, 'account'>>) => void attempt(async () => putAnswer(where, await ask(IdentitySchema, where, { method: 'POST', body: wish })));
  const active = accounts.find((one) => one.active);
  const asGh = active ? t('settings.git.active', { account: loginOf(active.id) }) : t('settings.git.asGh');
  const source = (isOwn: boolean) => t(isOwn ? 'settings.source.own' : 'settings.git.yours');
  return (
    <Part name={t('settings.git.name')}>
      <TextLine label={t('settings.git.author')} note={source(own.name)} value={value.name} onKeep={(name) => set({ name })} />
      <TextLine label={t('settings.git.email')} note={source(own.email)} value={value.email} onKeep={(email) => set({ email })} />
      {!guest && (
        <Line name={t('settings.git.account')} note={gh === 'there' || account ? t('settings.git.accountNote') : t(gh === 'none' ? 'settings.git.noGh' : 'change.issues.signedOut')}>
          {(gh === 'there' || account) && (
            <Menu
              button={<Button opens label={account ? loginOf(account) : asGh} hint={t('settings.git.account')} />}
              items={[
                { label: asGh, on: account === null, onPress: () => set({ account: null }) },
                'line',
                ...accounts.map(({ id }) => ({ label: loginOf(id), on: id === account, onPress: () => set({ account: id }) })),
              ]}
            />
          )}
        </Line>
      )}
      {account && !accounts.some(({ id }) => id === account) && <p className="leaf-sum">{t('settings.git.gone', { account: loginOf(account) })}</p>}
      {trouble}
    </Part>
  );
}
