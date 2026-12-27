import { BellOff, BellRing, CircleAlert, CornerLeftUp, GitBranch, GitFork, Monitor, MoreHorizontal } from 'lucide-react';
import type { ChatLine } from '../../protocol/wire.ts';
import { projectIn, projectName } from '../live/loose.ts';
import { useMachineOf } from '../live/machines.ts';
import { useChat, useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { ProjectMark } from '../parts/project-mark.tsx';
import { Tip } from '../parts/tip.tsx';
import { ringWhenDone, useWhenDone } from '../rings/when-done.ts';
import { around, said, t } from '../words/words.ts';
import { mute } from '../list/own.ts';
import { IssueHere } from './issue-here.tsx';
import { Piece } from './pieces.tsx';
import { addressOf } from './place.ts';

/** Says that it will ring when this chat is done, and ends that; it is set in the chat's menu. */
function WhenDone({ chatId }: { chatId: string }) {
  const { how, again } = useWhenDone(chatId);
  return how && <Button kind="bare" icon={BellRing} on hint={t(`list.ring.${how}`)} onPress={() => ringWhenDone(chatId, null, again)} />;
}

/** Which chat this is and where it works, or why it stands still. */
export function ChatHead({ chat }: { chat: ChatLine }) {
  const { cameFrom } = chat;
  const [parent, origin] = [useChat(chat.parentChatId ?? ''), useChat(cameFrom?.chatId ?? '')];
  const [before, after] = around('crew.of', 'name');
  const [ahead, behind] = around('frame.branchOf', 'name');
  const { projects } = useLists();
  const machine = useMachineOf(chat.id);
  const stuck = chat.stuck && (chat.stuck.isFull ? t('frame.diskFull') : t('frame.notWritten', { error: said(chat.stuck.text) }));
  return (
    <>
      <div className="chat-name">
        <Tip text={chat.title}><h1><bdi>{chat.title}</bdi></h1></Tip>
        {stuck ? <Tip text={stuck}><p className="stuck" role="status"><CircleAlert /><span>{stuck}</span></p></Tip> : (
          <p>
            {parent ? <a href={addressOf({ view: 'chat', chatId: parent.id })}><CornerLeftUp /><span>{before}<bdi>{parent.title}</bdi>{after}</span></a> : <><ProjectMark of={projectIn(chat.projectId, projects)} /><bdi>{projectName(chat.projectId, projects)}</bdi></>}
            {cameFrom && <a href={addressOf({ view: 'chat', chatId: cameFrom.chatId, ...(cameFrom.itemId && { itemId: cameFrom.itemId }) })}><GitFork /><span>{ahead}<bdi>{origin?.title ?? cameFrom.title}</bdi>{behind}</span></a>}
            {machine && <span><Monitor /><bdi>{machine.name}</bdi></span>}
            {chat.branch && chat.branch !== parent?.branch && <span><GitBranch /><bdi>{chat.branch}</bdi></span>}
          </p>
        )}
      </div>
      {chat.issue && <IssueHere chatId={chat.id} issue={chat.issue} />}
      {chat.muted ? <Button kind="bare" icon={BellOff} hint={t('list.quiet.on')} onPress={() => mute(chat.id, false)} /> : <WhenDone chatId={chat.id} />}
      <span className="over-of chat-menu"><Piece is="ChatMenu" chatId={chat.id} button={<Button kind="bare" icon={MoreHorizontal} hint={t('list.menu.open', { title: chat.title })} />} /></span>
    </>
  );
}
