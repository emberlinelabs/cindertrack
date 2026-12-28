import { Play, Server, Square, SquareTerminal } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DevServer, DevServers as Answer } from '../../protocol/shells.ts';
import { visible } from '../../protocol/visible.ts';
import { answerTrust } from '../chat/trust.ts';
import { openFile } from '../frame/open-file.ts';
import { go } from '../frame/place.ts';
import type { FilesOf } from '../live/looks.ts';
import { useOnScreen } from '../live/on-screen.ts';
import { askCore, wayTo } from '../panels/ask-core.ts';
import { Button } from '../parts/button.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Notice } from '../parts/notice.tsx';
import { Row } from '../parts/row.tsx';
import { useWhole } from '../parts/whole.ts';
import { useShells } from '../shells/shells-here.ts';
import { t } from '../words/words.ts';
import './dev-servers.css';

const file = '.claude/launch.json';
/** A server says nothing when it begins to listen. */
const looksEvery = 1_000;

export interface OwnServers extends Answer { trouble: string | null; press(name: string, go: 'start' | 'stop'): Promise<void>; hush(): void }

/** The servers the project's `.claude/launch.json` names, as they stand now; null: not known yet. */
export function useDevServers({ projectId, chatId }: Required<FilesOf>): OwnServers | null {
  const [found, setFound] = useState<Answer | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const way = wayTo({ projectId, chatId }, 'servers');
  // Its terminal may be ended or typed into elsewhere.
  const terminals = useShells(projectId)?.filter((one) => one.projectId === projectId).map(({ id, state, program }) => `${id} ${state} ${program}`).join();
  const isOnScreen = useOnScreen();
  useEffect(() => {
    if (!isOnScreen) return;
    let isMeant = true;
    const look = () => void askCore<Answer>(way).then((said) => isMeant && setFound(said), () => isMeant && setFound((now) => now ?? { servers: [], wrong: [] }));
    look();
    // The file may have been written meanwhile, by the agent or in an editor.
    const back = () => { if (document.visibilityState === 'visible') look(); };
    document.addEventListener('visibilitychange', back);
    return () => {
      isMeant = false;
      document.removeEventListener('visibilitychange', back);
    };
  }, [way, terminals, isOnScreen]);
  useEffect(() => {
    if (!found?.servers.some(({ state }) => state === 'starting')) return;
    const timer = setTimeout(() => void askCore<Answer>(way).then(setFound, () => setFound({ ...found })), looksEvery);
    return () => clearTimeout(timer);
  }, [found, way]);
  const press = useCallback(async (name: string, go: 'start' | 'stop') => {
    try {
      setFound(await askCore<Answer>(way, { method: 'POST', body: { name, go } }));
      setTrouble(null);
    } catch (error) {
      setTrouble((error as Error).message);
    }
  }, [way]);
  return found && { ...found, trouble, press, hush: () => setTrouble(null) };
}

/** Starts, stops and shows them. Pressed, one that is up opens in the browser. */
export function DevServers({ of, own: { servers, wrong, trouble, press, hush }, onOpen }: { of: Required<FilesOf>; own: OwnServers; onOpen: (address: string) => void }) {
  const [asked, setAsked] = useState<DevServer | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const line = useRef<HTMLPreElement>(null);
  const { mayAgree, more } = useWhole(line);
  async function agree({ id, name }: DevServer): Promise<void> {
    if (!mayAgree()) return;
    setAsked(null);
    try {
      await answerTrust(of, [id], true);
      setFailed(null);
      await press(name, 'start');
    } catch (error) {
      setFailed((error as Error).message);
    }
  }
  const said = failed ?? trouble;
  return (
    <div className="dev-servers">
      <h3>{t('browser.servers')}</h3>
      {said && <Notice level="trouble" onClose={() => { setFailed(null); hush(); }}>{said}</Notice>}
      {servers.map((one) => {
        const { name, state, port, shell } = one;
        const address = `localhost:${port}`;
        const runs = state === 'up' || state === 'starting';
        return (
          <Row
            key={name} lead={<Server />} name={name} onPress={state === 'up' ? () => onOpen(address) : undefined}
            under={state === 'off' ? <code dir="ltr">{visible(one.line)}</code> : <span role="status">{t(`browser.server.${state}`, { address })}</span>}
            end={(
              <>
                {shell && <Button icon={SquareTerminal} hint={t('browser.server.log', { name })} onPress={() => go({ view: 'terminal', chatId: of.chatId, path: shell })} />}
                {runs
                  ? <Button icon={Square} hint={t('browser.server.stop', { name })} onPress={() => press(name, 'stop')} />
                  : <Button icon={Play} hint={t('browser.server.start', { name })} onPress={() => (one.agreed ? press(name, 'start') : setAsked(one))} />}
              </>
            )}
          />
        );
      })}
      {wrong.length > 0 && (
        <p>{t('shell.commandsWrong', { names: wrong })} <Button kind="bare" label={t('panel.open')} onPress={() => void openFile({ view: 'files', chatId: of.chatId, path: file })} /></p>
      )}
      <Dialog
        name={t('shell.runAsk', { name: asked?.name ?? '' })} open={asked !== null} onClose={() => setAsked(null)}
        answers={<><Button label={t('panel.no')} onPress={() => setAsked(null)} /><Button label={t('shell.run')} onPress={() => agree(asked!)} /></>}
      >
        <p>{t('shell.runCame')}</p>
        <pre ref={line} className="terminal-text" dir="ltr">{visible(asked?.line ?? '')}</pre>
        {more > 0 && <p role="status">{t('ask.below', { count: more })}</p>}
      </Dialog>
    </div>
  );
}
