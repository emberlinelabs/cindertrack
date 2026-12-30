import { FolderOpen, Monitor } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AgentsSchema, HouseSchema, ProjectsSchema, installsHere, signsInHere, type Agent } from '../../protocol/services.ts';
import { glance } from '../chat/asked.ts';
import { Brand } from '../frame/brand.tsx';
import { go } from '../frame/place.ts';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { Code } from '../parts/code.tsx';
import { Logo } from '../parts/logo.tsx';
import { Mark } from '../parts/mark.tsx';
import { Notice } from '../parts/notice.tsx';
import { ProjectMark } from '../parts/project-mark.tsx';
import { useSettings } from '../settings/ask.ts';
import { LanguageMenu } from '../words/language-menu.tsx';
import { ago, said, t } from '../words/words.ts';
import { lookAgain, useInstall, useSignIn } from './agent-sign-in.tsx';
import { FolderPicker, short } from './folder-picker.tsx';
import '../frame/shell.css';
import { Home } from './homes/homes.tsx';
import './start.css';

const nobody: never[] = [];

/** The first time: which agents are here, in which folder to begin, and one button. */
export function FirstStart({ onBegun }: { onBegun: () => void }) {
  const { value: agents, error: noAgents } = useAnswer(AgentsSchema, '/api/agents');
  const { value: known, error: noProjects, again } = useAnswer(ProjectsSchema, '/api/projects');
  const { value: house } = useAnswer(HouseSchema, '/api/house');
  const settings = useSettings(null);
  useEffect(() => glance(''), []);
  const [chosen, setChosen] = useState<string | null>(null);
  const [isPicking, setPicking] = useState(false);
  const [showsAll, setShowsAll] = useState(false);
  const projects = (known?.projects ?? []).filter(({ missing }) => !missing).toSorted((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0));
  const projectId = chosen ?? projects[0]?.id;
  const all = agents?.agents ?? [];
  const isLooking = !agents || all.some(({ state }) => state === 'looking');
  const [here, others] = [all.filter(({ installed }) => installed), all.filter(({ installed, state, untried }) => !installed && !untried && state !== 'looking')];
  /** Why the last look for agents came to nothing. */
  const [noLook, setNoLook] = useState<Error | null>(null);
  const look = () => lookAgain().then(() => setNoLook(null), setNoLook);
  const picks = isPicking || (known !== null && projects.length === 0);
  const begin = (id: string) => { go({ view: 'new', projectId: id }, { replace: true }); onBegun(); };
  return (
    <div className="app" data-front="talk" data-first>
      <main className="talk">
        <div className="talk-body">
          {/* Nobody works yet, and nothing was chosen: it begins over the coals. */}
          <Home of="forge" living={nobody}>
          <div className="hello">
            <div className="hello-language">{settings.answer && <LanguageMenu quiet value={settings.answer.values.language} onChange={(language) => void settings.change({ set: { language } })} />}</div>
            {settings.trouble && <Notice level="trouble">{t('settings.notSaved', { why: settings.trouble })}</Notice>}
            <Brand />
            <h1>{t('frame.welcome')}</h1>
            <p>{house?.guest ? t('frame.welcomeGuest', { name: house.guest.of }) : t('frame.welcomeWhy')}</p>
            <section>
              <h2>{t('frame.agentsHere')}</h2>
              {here.map((agent) => <AgentLine key={agent.id} agent={agent} />)}
              {isLooking && !noAgents && <p className="hello-line hello-quiet">{t('frame.lookingForAgents')}</p>}
              {(noLook ?? noAgents) && <Notice level="trouble" answers={<Button label={t('state.tryAgain')} onPress={look} />}>{(noLook ?? noAgents)!.message}</Notice>}
              {!isLooking && !noLook && here.length === 0 && <Notice level="info" answers={<Button label={t('frame.lookAgain')} onPress={look} />}>{t('frame.noAgents')}</Notice>}
              {house?.hasGit === false && <Notice level="info">{t('frame.noGit')}</Notice>}
              {showsAll && others.map((agent) => <AgentLine key={agent.id} agent={agent} />)}
              {!showsAll && others.length > 0 && (
                <div className="hello-line"><span className="hello-quiet">{t('frame.moreAgents', { count: others.length })}</span><Button kind="bare" label={t('frame.show')} onPress={() => setShowsAll(true)} /></div>
              )}
            </section>
            <section>
              <h2>{t('frame.beginIn')}</h2>
              {noProjects && !known && <Notice level="trouble" answers={<Button label={t('state.tryAgain')} onPress={again} />}>{noProjects.message}</Notice>}
              <div role="radiogroup" aria-label={t('frame.beginIn')}>
                {projects.map((project) => {
                  const { id, name, path, chats, lastAt } = project;
                  return (
                  <label className="hello-folder" key={id}>
                    <input type="radio" name="folder" checked={id === projectId} onChange={() => { setChosen(id); setPicking(false); }} />
                    <b><ProjectMark of={project} /><bdi>{name}</bdi></b>
                    <code>{short(path, house?.computer.home)}</code>
                    <span>{chats > 0 ? t('frame.chatsAndWhen', { count: chats, when: lastAt === null ? '' : ago(lastAt) }) : ''}</span>
                  </label>
                  );
                })}
              </div>
              {picks ? (
                // Whoever has gone to a folder and takes it has said all there is to say.
                <FolderPicker onChosen={({ id }) => begin(id)} {...(projects.length > 0 && { onClose: () => setPicking(false) })} />
              ) : known && (
                <button type="button" className="hello-other" onClick={() => setPicking(true)}><FolderOpen />{t('frame.otherFolder')}</button>
              )}
              <button type="button" className="hello-other" onClick={() => go({ view: 'settings', page: 'machines' })}><Monitor />{t('settings.machineThere.elsewhere')}</button>
            </section>
            <div className="hello-begin">
              <Button kind="main" label={t('frame.begin')} off={!projectId} onPress={() => begin(projectId!)} />
              <span>{t(known && !projectId ? 'frame.folderFirst' : 'frame.noAccount')}</span>
            </div>
          </div>
          </Home>
        </div>
      </main>
    </div>
  );
}

/** One agent: it is ready, or what the person has to do for it. */
function AgentLine({ agent }: { agent: Agent }) {
  const [isOpen, setOpen] = useState(false);
  const [signIn, install] = [useSignIn(agent), useInstall(agent)];
  const isHere = signsInHere(agent);
  const { id, label, installed, signedIn, state, toDo, trouble } = agent;
  const needs = !installed || signedIn === false || state === 'broken' || state === 'slow';
  const name = !installed ? t('frame.howToAdd') : signedIn === false ? t('frame.signInAgent') : t('frame.whatIsWrong');
  return (
    <>
      <div className="hello-line">
        <Logo of={id} size={16} /><b>{label}</b>
        {isHere ? signIn.button : needs ? <Button kind={isOpen || !installed ? 'bare' : 'plain'} label={isOpen ? t('frame.leaveIt') : name} onPress={() => setOpen(!isOpen)} />
          : <span className="hello-ok"><Mark state="done" />{t(signedIn ? 'frame.signedIn' : 'frame.isHere')}</span>}
      </div>
      {isHere && <>{signIn.terminal}{signIn.trouble}</>}
      {needs && !isHere && isOpen && (
        <div className="hello-how">
          {trouble && <p>{said(trouble)}</p>}
          {toDo?.command && <>{!installsHere(agent) && <p>{t('frame.runThis')}</p>}<Code text={toDo.command} /></>}
          {installsHere(agent) && <>{install.terminal}{install.button}{install.trouble}</>}
          {toDo?.address && <p><a href={toDo.address} target="_blank" rel="noreferrer">{toDo.address}</a></p>}
          {!toDo && !trouble && <p>{t('frame.noWay')}</p>}
          <Button label={t('frame.lookAgain')} onPress={() => lookAgain(id)} />
        </div>
      )}
    </>
  );
}
