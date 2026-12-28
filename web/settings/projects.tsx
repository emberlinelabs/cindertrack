import { Fragment } from 'react';
import { z } from 'zod';
import { isBranchName, portName, usualBranch } from '../../protocol/git.ts';
import type { Landing } from '../../protocol/goals.ts';
import type { Agent } from '../../protocol/services.ts';
import type { ProjectLine } from '../../protocol/wire.ts';
import { TrustSchema } from '../../protocol/trust.ts';
import { visible } from '../../protocol/visible.ts';
import { BrowserSwitches } from '../browser/switches.tsx';
import { answersChanged, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { isLoose } from '../live/loose.ts';
import { useLists } from '../live/use-store.ts';
import { wayTo } from '../panels/ask-core.ts';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { Logo } from '../parts/logo.tsx';
import { Menu } from '../parts/menu.tsx';
import { Switch } from '../parts/switch.tsx';
import { t } from '../words/words.ts';
import { useAgents, useSettings } from './ask.ts';
import { AlonePart } from './alone.tsx';
import { EnvironmentPart } from './environment.tsx';
import { putAway, renameProject } from '../list/project-acts.ts';
import { GoneProjects } from './gone-projects.tsx';
import { IdentityPart } from './identity.tsx';
import { AsAll, GiveBack, Leaf, Line, Part, ScopeMenu, sourceOf, TextLine, Troubles, useAttempt, useScope, withSource } from './pieces.tsx';
import { ServersPart } from './servers.tsx';

/** Where this project differs from what the page of the agent says for all. */
function May({ agent: { id, label, abilities, start, chosen }, project }: { agent: Agent; project: string }) {
  const own = chosen.project?.permission ?? null;
  const { trouble, attempt } = useAttempt();
  const keep = (permission: Agent['start']['permission'] | null) => void attempt(async () => {
    await ask(z.unknown(), `/api/agents/${encodeURIComponent(id)}/start`, { method: 'POST', body: { permission, project } });
    answersChanged(['agents']);
  });
  return (
    <>
      <Line lead={<Logo of={id} />} name={label} note={own ? t('settings.source.own') : chosen.all.permission ? t('settings.source.all') : undefined}>
        <Menu
          button={<Button opens label={t(`box.permissions.${start.permission}`)} />}
          items={[
            ...(own ? [{ label: t('settings.asAll'), on: false, onPress: () => keep(null) }, 'line' as const] : []),
            ...abilities.permissions.map((permission) => ({ label: t(`box.permissions.${permission}`), on: permission === start.permission, onPress: () => keep(permission) })),
          ]}
        />
      </Line>
      {trouble}
    </>
  );
}

/** What it is called here, where it lies, what makes a new folder of it ready, and the way off the lists: its chats go with it and come back with it. */
function Itself({ project, settings: { answer, change } }: { project: ProjectLine; settings: ReturnType<typeof useSettings> }) {
  const { trouble, attempt } = useAttempt();
  const isOurs = isLoose(project.id);
  const { value: trust } = useAnswer(TrustSchema, wayTo({ projectId: project.id }, 'trust'));
  /** A command for the folders that chats get for themselves: the person's own, else the one that comes with the repository. */
  const line = (step: 'setup' | 'cleanup') => {
    const value = answer!.values[step] ?? '';
    const brought = value === '' ? trust?.brought.find((one) => one.step === step)?.runs : undefined;
    return <TextLine label={t(`settings.projects.${step}`)} note={brought ? t('settings.projects.brings', { command: visible(brought) }) : t(`settings.projects.${step}Note`)} value={value} onKeep={(command) => change({ set: { [step]: command || null } })} />;
  };
  return (
    <section className="leaf-part">
      {!isOurs && <TextLine label={t('settings.projects.label')} value={project.name} onKeep={(name) => name && void attempt(() => renameProject(project.id, name))} />}
      <Line name={t('settings.projects.folder')} note={project.missing ? t('settings.projects.gone') : undefined}><bdi className="leaf-path"><code>{project.path}</code></bdi></Line>
      {!isOurs && answer && <>{line('setup')}{line('cleanup')}</>}
      {trouble}
      {!isOurs && (
        <div className="leaf-acts">
          <Button label={t('settings.projects.putAway')} hint={t('settings.projects.putAwayOf', { project: project.name })} onPress={async () => void (await attempt(() => putAway([project])))} />
          <p className="leaf-words">{t('settings.projects.awayNote')}</p>
        </div>
      )}
    </section>
  );
}

/** What belongs to a project: where it lies, how its code lands, what tests it, what agents may do there. */
export function Projects() {
  const [scope] = useScope();
  const { projects } = useLists();
  const settings = useSettings(scope);
  const { value: agents } = useAgents(scope);
  const { answer, change } = settings;
  const project = projects.find(({ id }) => id === scope);
  const land = (part: Partial<Landing>) => change(({ landing }) => ({ set: { landing: { ...landing, ...part } } }));
  return (
    <Leaf name={t('settings.projects.name')} aside={<ScopeMenu />} note={projects.length === 0 ? t('settings.projects.none') : project ? undefined : t('settings.projects.chooseOne')}>
      <Troubles settings={settings} />
      {project && <Itself key={project.id} project={project} settings={settings} />}
      {answer && (
        // What was written for one project and not taken does not stand there for the next.
        <Fragment key={scope}>
          <Part name={t('settings.projects.landing')} note={t('settings.projects.landingNote')} aside={<AsAll settings={settings} names={['landing']} />}>
            <Choice
              name={t('settings.projects.landing')}
              value={answer.values.landing.how}
              options={(['merge', 'merge-push', 'commit', 'pull-request'] as const).map((how) => ({ value: how, label: t(`settings.projects.how.${how}`) }))}
              onChange={(how) => land({ how })}
            />
            {answer.values.landing.how === 'merge' && <p className="leaf-sum">{t('settings.projects.mergeNote')}</p>}
            {answer.values.landing.how !== 'commit' && <TextLine label={t('settings.projects.into')} note={t('settings.projects.intoNote')} value={answer.values.landing.into ?? ''} faultOf={(into) => (into === '' || isBranchName(into) ? undefined : t('settings.projects.noBranch'))} onKeep={(into) => land({ into: into || null })} />}
            {(answer.values.landing.how === 'merge' || answer.values.landing.how === 'merge-push') && <TextLine label={t('settings.projects.after')} value={answer.values.landing.after ?? ''} onKeep={(after) => land({ after: after || null })} />}
            <Line name={t('goal.committer')} note={t('settings.projects.committerNote')}>
              <Choice name={t('goal.committer')} value={answer.values.landing.commits ?? 'app'} options={[{ value: 'app', label: t('goal.appCommits') }, { value: 'agent', label: t('settings.projects.agentCommits') }]} onChange={(commits) => land({ commits })} />
            </Line>
            <div className="leaf-switch">
              <Switch label={t('settings.projects.credits')} hint={withSource(t('settings.projects.creditsNote'), sourceOf(answer, ['creditLines']))} on={answer.values.creditLines} onChange={(creditLines) => change({ set: { creditLines } })} />
              <GiveBack settings={settings} names={['creditLines']} />
            </div>
          </Part>
          {project && <AlonePart key={`alone ${project.id}`} project={project.id} settings={settings} />}
          {project && !project.missing && <IdentityPart key={`git ${project.id}`} project={project.id} />}
          <Part name={t('settings.projects.trees')} note={t('settings.projects.treesNote')} aside={<AsAll settings={settings} names={['treesIn', 'branchNames']} />}>
            <TextLine label={t('settings.projects.treesIn')} note={t('settings.projects.treesInNote')} value={answer.values.treesIn} onKeep={(treesIn) => change({ set: { treesIn } })} />
            <TextLine label={t('settings.projects.branchNames')} note={t('settings.projects.branchNamesNote', { example: '{name}', type: '{type}' })} value={answer.values.branchNames} onKeep={(branchNames) => change({ set: { branchNames: branchNames || usualBranch } })} />
            <p className="leaf-sum">{t('settings.projects.port', { name: portName })}</p>
          </Part>
          <Part name={t('settings.projects.commands')} aside={<AsAll settings={settings} names={['tests', 'checkMinutes']} />}>
            <TextLine label={t('settings.projects.tests')} note={t('settings.projects.testsNote')} value={answer.values.tests ?? ''} onKeep={(tests) => change({ set: { tests: tests || null } })} />
            <TextLine
              label={t('settings.projects.minutes')} kind="number" unit={t('settings.projects.minutesUnit')} value={String(answer.values.checkMinutes)}
              faultOf={(minutes) => (/^\d+$/.test(minutes) && Number(minutes) >= 1 && Number(minutes) <= 240 ? undefined : t('settings.wholeFrom', { least: 1, most: 240 }))}
              onKeep={(minutes) => change({ set: { checkMinutes: Number(minutes) } })}
            />
          </Part>
          {project && (
            <Part name={t('settings.projects.may')} note={t('settings.projects.mayNote')}>
              {agents?.agents.filter(({ installed, signedIn, isMet }) => installed && signedIn !== false && isMet !== false).map((agent) => <May key={agent.id} agent={agent} project={project.id} />)}
            </Part>
          )}
          {project && (
            <Part name={t('frame.browser')}>
              <BrowserSwitches key={project.id} projectId={project.id} />
            </Part>
          )}
          {project && <><EnvironmentPart key={project.id} of={{ project: project.id }} /><ServersPart project={project.id} /></>}
        </Fragment>
      )}
      {scope === null && <GoneProjects />}
    </Leaf>
  );
}
