import type { ChatLine } from '../../protocol/wire.ts';
import { move } from '../list/own.ts';
import { useMachineOf } from '../live/machines.ts';
import { FolderPicker } from './folder-picker.tsx';

/** Any folder of the chat's own computer for it to go on in: it becomes a project, if it is none. */
export default function MoveFolder({ chat, onClose }: { chat: ChatLine; onClose: () => void }) {
  return <FolderPicker machine={useMachineOf(chat.id) ?? null} beside={chat.folder} onChosen={({ id }) => { onClose(); void move(chat.id, id); }} onClose={onClose} />;
}
