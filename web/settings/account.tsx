import { useState } from 'react';
import { signsOutHere, type Agent } from '../../protocol/services.ts';
import { Button } from '../parts/button.tsx';
import { Code } from '../parts/code.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { lookAgain, useTerminalHere } from '../start/agent-sign-in.tsx';
import { t } from '../words/words.ts';
import { AccountsPart } from './accounts.tsx';
import { LimitsLine } from './limits.tsx';
import { Line, Part, useAttempt } from './pieces.tsx';

/** Who an agent is signed in as, and the way out of it, also to sign in as somebody else: by its own command, in a terminal the person sees, once they have said yes. */
export function AccountPart({ agent, stands }: { agent: Agent; /** In words. */ stands: string }) {
  const { id, label, isAsked, isFree, abilities: { signOut } } = agent;
  const [isAsking, setAsking] = useState(false);
  const { trouble, attempt } = useAttempt();
  // It goes once nobody is signed in any more, for this page has "Sign in" then. With an account left over it stays until it is closed.
  const { isOpen, open, leave, terminal, trouble: refused } = useTerminalHere({ says: t('settings.agent.signOutRuns', { agent: label }), look: () => lookAgain(id) });
  const start = async () => {
    setAsking(false);
    await open(`/api/agents/${encodeURIComponent(id)}/sign-out`);
  };
  const its = (
    <Line name={stands} note={signOut === false && !isFree && t('settings.agent.signOutThere', { agent: label })}>
      <Button kind="bare" label={t('box.lookAgain')} busy={isAsked && t('settings.habits.checkupRuns')} onPress={async () => void (await attempt(() => lookAgain(id)))} />
      {isOpen ? <Button label={t('keys.close')} onPress={leave} /> : signOut !== false && !isFree && <Button label={t('settings.agent.signOut')} onPress={() => setAsking(true)} />}
    </Line>
  );
  const rest = (
    <>
      {terminal}
      <LimitsLine agent={id} label={label} />
      {trouble}
      {refused}
      {signOut !== false && (
        <Dialog
          name={t('settings.agent.signOutAsk', { agent: label })} open={isAsking} onClose={() => setAsking(false)}
          answers={<><Button label={t('desk.cancel')} onPress={() => setAsking(false)} />{signsOutHere(agent) && <Button label={t('settings.agent.signOutYes')} onPress={start} />}</>}
        >
          <p>{t('settings.agent.signOutTells', { agent: label })}</p>
          {!signsOutHere(agent) && <><p>{t('settings.agent.toDo')}</p><Code text={signOut} /></>}
        </Dialog>
      )}
    </>
  );
  if (agent.accounts) return <AccountsPart agent={agent} onSignOut={signOut === false || isFree || isOpen ? undefined : () => setAsking(true)} foot={rest}>{its}</AccountsPart>;
  return <Part name={t('settings.agent.account')}>{its}{rest}</Part>;
}
