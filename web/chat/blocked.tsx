import type { ReactNode } from 'react';

import type { Agent } from '../../protocol/services.ts';
import type { LineState } from '../live/connection.ts';
import { Button } from '../parts/button.tsx';
import { megabytes, moment, said, t } from '../words/words.ts';
import { lookAgain, type Meter } from './asked.ts';
import { webAddress } from './form.ts';

/** Why a message cannot go now. `waits`: it can be sent all the same, and goes when that is over. */
export type Block =
  | { why: 'no-project' } | { why: 'folder'; path: string } | { why: 'no-agent' } | { why: 'not-installed' | 'signed-out'; agent: Agent }
  | { why: 'limit'; agent: string; until: number | null } | { why: 'away' } | { why: 'library'; agent: Agent };
export const waits = ({ why }: Block): boolean => why === 'away' || why === 'limit' || why === 'library';

export function blockOf(now: { line: LineState; /** Null: no project is chosen. */ folder: { path: string; missing: boolean } | null; agents: Agent[] | undefined; agent: Agent | undefined; meters: Meter[]; at: number }): Block | null {
  const { line, folder, agents, agent, meters, at } = now;
  if (!folder) return { why: 'no-project' };
  if (folder.missing) return { why: 'folder', path: folder.path };
  if (agent && agent.state !== 'looking') {
    if (!agent.installed) return { why: 'not-installed', agent };
    if (agent.signedIn === false) return { why: 'signed-out', agent };
  } else if (!agent && agents && agents.every(({ state }) => state !== 'looking')) return { why: 'no-agent' };
  if (line.is === 'away') return { why: 'away' };
  if (agent?.installed && agent.library && agent.library.state !== 'missing') return { why: 'library', agent };
  const over = meters.filter(({ blocked, resetsAt, only }) => blocked && only === null && (resetsAt === null || resetsAt > at));
  if (agent && over.length > 0) return { why: 'limit', agent: agent.label, until: over.some(({ resetsAt }) => resetsAt === null) ? null : Math.max(...over.map(({ resetsAt }) => resetsAt!)) };
  return null;
}

/** Says which it is, and gives the way out. The words in the box stay. */
export function Blocked({ block, beside, onNewChat }: { block: Block; /** The project it is about. */ beside: string; onNewChat?: () => void }): ReactNode {
  const again = (id?: string) => <Button onPress={() => lookAgain(id, beside).then(() => {}, () => {})} label={t('box.lookAgain')} />;
  if (block.why === 'away') return <p className="blocked" role="status">{t('box.away')}</p>;
  if (block.why === 'no-project') return <p className="blocked" role="status">{t('box.noProject')}</p>;
  if (block.why === 'limit') {
    const { agent, until } = block;
    return <p className="blocked" role="status">{until === null ? t('box.limitOpen', { agent }) : t('box.limit', { agent, time: moment(until) })}</p>;
  }
  if (block.why === 'library') {
    const { id, label, library } = block.agent;
    const { by, bytes, state, trouble } = library!;
    if (state === 'fetching') return <p className="blocked" role="status">{t('box.fetching', { by, size: megabytes(bytes) })}</p>;
    return <div className="blocked" role="status"><p>{t('box.notFetched', { by, agent: label, why: said(trouble ?? '') })}</p>{again(id)}</div>;
  }
  if (block.why === 'folder') {
    return <div className="blocked" role="status"><p>{t('box.missingFolder', { path: block.path })}</p>{onNewChat && <Button onPress={onNewChat} label={t('box.newChat')} />}</div>;
  }
  if (block.why === 'no-agent') return <div className="blocked" role="status"><p>{t('box.noAgent')}</p>{again()}</div>;
  const { id, label, toDo } = block.agent;
  const page = toDo?.address ? webAddress(toDo.address) : null;
  return (
    <div className="blocked" role="status">
      <p>{t(block.why === 'not-installed' ? 'box.missingAgent' : 'box.signedOutAgent', { agent: label })}{toDo?.command && <> {t('box.runThis')} <code dir="ltr">{toDo.command}</code></>}</p>
      {page && <Button onPress={() => void window.open(page, '_blank', 'noopener,noreferrer')} label={t('box.openPage')} />}
      {again(id)}
    </div>
  );
}
