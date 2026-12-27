import { UserRound } from 'lucide-react';

import { BeginsAsSchema } from '../../protocol/begins-as.ts';
import { useAgents } from '../chat/asked.ts';
import { useChoice, writeDraft } from '../chat/draft.ts';
import { wayBeside } from '../live/machines.ts';
import { useAsked } from '../live/use-asked.ts';
import { Button } from '../parts/button.tsx';
import { Menu } from '../parts/menu.tsx';
import { facts, t } from '../words/words.ts';

/** As which of the person's own agents or profiles the chat begins. Where the agent of the box has none, nobody is asked. */
export function BeginAs({ projectId }: { projectId: string }) {
  const known = useAgents(projectId);
  const name = `new:${projectId}`;
  const choice = useChoice(name);
  const agent = known?.agents.find(({ id }) => id === choice?.adapter) ?? known?.agents.find(({ id }) => id === known.first);
  return agent?.abilities.beginsAs ? <Of key={agent.id} agent={agent} projectId={projectId} now={choice && 'as' in choice.options ? choice.options.as : agent.start.as} onPick={(as) => writeDraft(name, (one) => ({ ...one, choice: { adapter: agent.id, options: { ...agent.start, ...agent.last, ...one.choice?.options, as } } }))} /> : null;
}

function Of({ agent, projectId, now, onPick }: { agent: { id: string; label: string }; projectId: string; now: string | undefined; onPick(as: string | undefined): void }) {
  const { value, error, again } = useAsked(BeginsAsSchema, wayBeside(projectId, `/api/agent-files/as?${new URLSearchParams({ project: projectId, agent: agent.id })}`));
  if (error && !value) return <Button kind="bare" icon={UserRound} label={t('state.tryAgain')} hint={facts(t('frame.as'), error.message)} onPress={again} />;
  if (!value || value.all.length === 0) return null;
  const itself = t('frame.asItself', { agent: agent.label });
  return (
    <Menu
      find={value.all.length > 10} button={<Button kind="bare" icon={UserRound} label={now ?? itself} hint={t('frame.as')} opens />}
      items={[{ label: itself, on: now === undefined, onPress: () => onPick(undefined) }, ...value.all.map(({ name, about }) => ({ label: name, about, on: name === now, onPress: () => onPick(name) }))]}
    />
  );
}
