import { Paperclip, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from './button.tsx';
import { Card } from './card.tsx';
import { Choice } from './choice.tsx';
import { PickOne } from './select.tsx';
import { TextArea } from './text-area.tsx';
import './email-draft.css';

interface Contact { name: string; address: string }
/** The same message in another tone. */
interface Tone { id: string; label: string; text: string }
/** All it says, for it has no words of its own. */
interface DraftWords { to: string; message: string; tone: string; discard: string; send: string; undo: string; sent: (to: string) => string; discarded: string }

/** A mail an agent wrote, to be read, changed and sent, or not. Once that is decided it is one line, with the way back. */
export function EmailDraft({ about, contacts, tones, file, words, onSend, onUndo }: { about: string; contacts: Contact[]; tones: Tone[]; file?: string; words: DraftWords; onSend: (mail: { to: string; text: string }) => void | Promise<void>; onUndo: () => void }) {
  const [to, setTo] = useState(contacts[0]?.address ?? '');
  const [tone, setTone] = useState(tones[0]?.id ?? '');
  /** What was written over the words of a tone stays with that tone. */
  const [own, setOwn] = useState<Record<string, string>>({});
  const [end, setEnd] = useState<'sent' | 'discarded' | null>(null);
  const text = own[tone] ?? tones.find(({ id }) => id === tone)?.text ?? '';
  if (end) return <div className="email-draft" data-over="" role="status"><span>{end === 'sent' ? words.sent(to) : words.discarded}</span><Button kind="bare" icon={Undo2} label={words.undo} onPress={() => { setEnd(null); onUndo(); }} /></div>;
  return (
    <div className="email-draft">
      <Card
        name={about} note={file && <span className="file"><Paperclip className="small" aria-hidden="true" /><bdi>{file}</bdi></span>}
        foot={<><Choice name={words.tone} look="pills" value={tone} options={tones.map(({ id, label }) => ({ value: id, label }))} onChange={setTone} /><span className="acts"><Button label={words.discard} onPress={() => setEnd('discarded')} /><Button kind="main" label={words.send} off={!to || !text.trim()} onPress={async () => { await onSend({ to, text }); setEnd('sent'); }} /></span></>}
      >
        <div className="to"><span>{words.to}</span><PickOne name={words.to} value={to} options={contacts.map(({ name, address }) => ({ value: address, label: name, about: address }))} onChange={setTo} /></div>
        <TextArea label={words.message} value={text} rows={4} onChange={({ target }) => setOwn({ ...own, [tone]: target.value })} />
      </Card>
    </div>
  );
}
