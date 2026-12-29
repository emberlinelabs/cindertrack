import type { ReactNode } from 'react';

import type { Agent } from '../../protocol/services.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { act } from '../live/act.ts';
import type { LineState } from '../live/connection.ts';
import { Button } from '../parts/button.tsx';
import { guard } from '../parts/whole.ts';
import { megabytes, moment, said, t } from '../words/words.ts';
import { lookAgain, useHeldUntil, type Meter } from './asked.ts';
import { webAddress } from './form.ts';

/** Why a message cannot go now. `waits`: it can be sent all the same, and goes when that is over. */
export type Block =
  | { why: 'no-project' } | { why: 'folder'; path: string } | { why: 'no-agent' } | { why: 'not-installed' | 'signed-out'; agent: Agent }
  | { why: 'limit'; agent: string; until: number | null } | { why: 'away' } | { why: 'library'; agent: Agent };
export const waits = ({ why }: Block): boolean => why === 'away' || why === 'limit' || why === 'library';

export function blockOf(now: {
  line: LineState; /** Null: no project is chosen. */ folder: { path: string; missing: boolean } | null; agents: Agent[] | undefined; agent: Agent | undefined; meters: Meter[];
  /** That of the chat (`ChatLine`): it waits a little longer than the limit lasts. */ goesOnAt: number | undefined; at: number;
}): Block | null {
  const { line, folder, agents, agent, meters, goesOnAt, at } = now;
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
  if (agent && goesOnAt !== undefined) return { why: 'limit', agent: agent.label, until: goesOnAt };
  return null;
}

/** What the limit has stopped goes on by itself only where somebody said so: for all chats in the settings, for this one here. */
function StoppedByLimit({ chat, agent, until }: { chat: ChatLine; agent: string; until: number | null }): ReactNode {
  const heldUntil = useHeldUntil(chat.id);
  // The button that takes it back comes in the place of the other one, and the second of two presses in a row is not for it.
  const goOn = (on: boolean) => async () => { await Promise.all([act({ type: 'go-on-after-limit', chatId: chat.id, on }), new Promise((done) => setTimeout(done, guard))]); };
  if (chat.goesOnAt !== undefined) return <><p>{t('box.limitGoesOn', { agent, time: moment(chat.goesOnAt) })}</p><Button kind="bare" onPress={goOn(false)} label={t('frame.leaveIt')} /></>;
  // Of a helper its parent decides what becomes of the rest.
  return <><p>{limitWords(agent, until)}</p>{typeof heldUntil === 'number' && !chat.helper && <Button onPress={goOn(true)} label={t('box.goOnThen')} />}</>;
}
const limitWords = (agent: string, until: number | null) => (until === null ? t('box.limitOpen', { agent }) : t('box.limit', { agent, time: moment(until) }));

/** Says which it is, and gives the way out. The words in the box stay. */
export function Blocked({ block, chat, beside, onNewChat }: { block: Block; /** Null: a new one. */ chat: ChatLine | null; /** The project it is about. */ beside: string; onNewChat?: () => void }): ReactNode {
  const again = (id?: string) => <Button onPress={() => lookAgain(id, beside).then(() => {}, () => {})} label={t('box.lookAgain')} />;
  if (block.why === 'away') return <p className="blocked" role="status">{t('box.away')}</p>;
  if (block.why === 'no-project') return <p className="blocked" role="status">{t('box.noProject')}</p>;
  if (block.why === 'limit') {
    const { agent, until } = block;
    return <div className="blocked" role="status">{chat ? <StoppedByLimit chat={chat} agent={agent} until={until} /> : <p>{limitWords(agent, until)}</p>}</div>;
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
