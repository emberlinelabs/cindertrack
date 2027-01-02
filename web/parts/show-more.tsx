// The second half of the page of all parts: those made after affectUI. Some of them no screen uses yet; they stand here to be looked at, and for whoever needs one.
import { CalendarClock, Heart, MessageCircle, Pencil, Repeat2, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Avatars } from './avatar.tsx';
import { Badge } from './badge.tsx';
import { Breadcrumb, crumbsOf } from './breadcrumb.tsx';
import { Button } from './button.tsx';
import { Card } from './card.tsx';
import { ChangeSummary } from './change-summary.tsx';
import { Checkbox } from './checkbox.tsx';
import { ColorPicker } from './color-picker.tsx';
import { hexOf } from './colour-sums.ts';
import { CommentThread } from './comment-thread.tsx';
import { useContextMenu } from './context-menu.tsx';
import { Calendar } from './date-picker.tsx';
import { EmailDraft } from './email-draft.tsx';
import { EmptyState } from './empty-state.tsx';
import { FilterMenu } from './filter-menu.tsx';
import { HoverCard } from './hover-card.tsx';
import { Kbd } from './kbd.tsx';
import { Logo } from './logo.tsx';
import { MomentField } from './moment-field.tsx';
import { NotificationStack } from './notification-stack.tsx';
import { OtpInput } from './otp-input.tsx';
import { Pagination } from './pagination.tsx';
import { Pane } from './pane.tsx';
import { ProfileMenu } from './profile-menu.tsx';
import { ProgressTracker } from './progress-tracker.tsx';
import { Rating } from './rating.tsx';
import { ReactionBar } from './reaction-bar.tsx';
import { ScrollArea } from './scroll-area.tsx';
import { FormSelect, PickOne } from './select.tsx';
import { Separator } from './separator.tsx';
import { Loading } from './skeleton.tsx';
import { Spinner } from './spinner.tsx';
import { TagInput } from './tag-input.tsx';
import { TextArea } from './text-area.tsx';
import { ThinkingLoader } from './thinking-loader.tsx';
import { TipsPanel } from './tips-panel.tsx';
import { ToggleGroup } from './toggle-group.tsx';

const Part = ({ name, children }: { name: string; children: ReactNode }) => <section><h2>{name}</h2>{children}</section>;
/** A value that lives where it is drawn. */
function Live<T>({ first, children }: { first: T; children: (value: T, set: (value: T) => void) => ReactNode }) {
  const [value, set] = useState(first);
  return <>{children(value, set)}</>;
}
const samples = [22, 218, 152].map((hue) => hexOf({ hue, full: 0.72, bright: 0.85 }));
const none = () => {};
function OtherButton() {
  const { onContextMenu, menu } = useContextMenu('Chat', () => [{ label: 'Rename', icon: Pencil, fact: 'F2', onPress: none }, 'line', { label: 'Delete chat', icon: Trash2, danger: true, onPress: none }]);
  return <div className="line" onContextMenu={onContextMenu}>Press here with the other button{menu}</div>;
}
const minutesAgo = (count: number) => Date.now() - count * 60_000;

export function MoreParts() {
  return (
    <>
      <Part name="Checkbox"><div className="stack">
        <Checkbox label="All" some checked={false} onChange={none} />
        <Checkbox label="Run the tests" note="Only of the files that changed" defaultChecked />
        <Checkbox label="Push to GitHub" />
        <Checkbox label="Cannot be changed" checked disabled />
      </div></Part>
      <Part name="ToggleGroup"><Live first={['run', 'wait']}>{(value, set) => <ToggleGroup name="State" value={value} onChange={set} options={[{ value: 'run', label: 'Working' }, { value: 'wait', label: 'Waits for you' }, { value: 'bad', label: 'Failed' }]} />}</Live></Part>
      <Part name="PickOne, FormSelect"><div className="stack">
        <Live first="claude">{(value, set) => <div className="line"><PickOne name="Model" value={value} onChange={set} options={[{ value: 'claude', label: 'Opus 5.6', icon: <Logo of="claude" /> }, { value: 'codex', label: 'GPT-6', icon: <Logo of="codex" /> }, { value: 'pi', label: 'GLM 6', icon: <Logo of="pi" /> }]} /></div>}</Live>
        <FormSelect aria-label="Branch" defaultValue="main"><option>main</option><option>fix/plus-on-a-phone</option></FormSelect>
      </div></Part>
      <Part name="FilterMenu"><Live first={{ agent: ['claude'] } as Record<string, string[]>}>{(value, set) => <FilterMenu button={<Button label="Filter" opens />} name="Filter" clear="Clear all" value={value} onChange={set} groups={[{ id: 'agent', label: 'Agent', options: [{ id: 'claude', label: 'Claude', icon: <Logo of="claude" />, count: '12' }, { id: 'codex', label: 'Codex', icon: <Logo of="codex" />, count: '3' }] }, { id: 'state', label: 'State', options: [{ id: 'run', label: 'Working' }, { id: 'bad', label: 'Failed' }] }]} />}</Live></Part>
      <Part name="OtpInput"><Live first="42AB">{(value, set) => <OtpInput aria-label="Code" value={value} length={8} group={4} onChange={(typed) => set(typed.toUpperCase().slice(0, 8))} />}</Live></Part>
      <Part name="MomentField"><div className="line"><MomentField type="date" aria-label="Day" defaultValue="2027-01-04" /><MomentField type="time" aria-label="Time" defaultValue="09:30" /><MomentField type="datetime-local" aria-label="Moment" defaultValue="2027-01-04T09:30" /></div></Part>
      <Part name="Calendar"><Live first="2027-01-04">{(value, set) => <Calendar value={value} min="2027-01-02" onPick={set} />}</Live></Part>
      <Part name="TagInput"><Live first={['package.json', 'migrations/**']}>{(value, set) => <TagInput label="Never touch" note="A file or a pattern" value={value} onChange={set} />}</Live></Part>
      <Part name="TextArea"><Live first="Keep the answers short.">{(value, set) => <TextArea label="Instructions" note="Go into every chat of this project" value={value} maxLength={28} onChange={({ target }) => set(target.value)} />}</Live></Part>
      <Part name="ColorPicker"><Live first={samples[0]!}>{(value, set) => <ColorPicker name="Colour" value={value} onChange={set} samples={samples} words={{ code: 'Code', hue: 'Hue', area: 'Fullness and brightness', wrong: 'Six signs, 0 to 9 and a to f' }} />}</Live></Part>
      <Part name="Kbd"><div className="line">Find a chat <Kbd>⌘K</Kbd> Send <Kbd>⌘⏎</Kbd></div></Part>
      <Part name="Breadcrumb"><Breadcrumb steps={[...crumbsOf('web/parts', none), { label: 'button.tsx' }]} /><Breadcrumb steps={crumbsOf('/home/ada/work/cindertrack/web/parts/logos', none, '/home/ada')} /></Part>
      <Part name="HoverCard"><div className="line"><HoverCard card={() => <p>Opus 5.6, effort low. Reads 12 files.</p>}><a href="#reviewer">Reviewer</a></HoverCard></div></Part>
      <Part name="ContextMenu"><OtherButton /></Part>
      <Part name="ProfileMenu"><ProfileMenu button={<Button label="Ada Lovelace" opens />} name="Ada Lovelace" address="ada@example.com" items={[{ label: 'Settings', onPress: none }, { label: 'Sign out', onPress: none }]} /></Part>
      <Part name="EmptyState"><EmptyState icon={CalendarClock} name="No schedule yet" act={<Button label="Add a schedule" onPress={none} />}>Work that comes back stands here, with its next run.</EmptyState><EmptyState look="row" act={<Button label="Add…" onPress={none} />}>Keys you make for programs stand here.</EmptyState><EmptyState name="Nothing found" /></Part>
      <Part name="Pane"><Pane name="Runs" note="14" end="the longest 4 min" foot="Yesterday and before"><p>What lies between two hairlines</p></Pane></Part>
      <Part name="Card"><Card name="Reviewer" note="Reads large changes again" aside={<Badge state="working">Working</Badge>} foot={<><span>142 turns this week</span><Button label="Open" onPress={none} /></>} /></Part>
      <Part name="Badge"><div className="line"><Badge>low</Badge><Badge state="working">Working</Badge><Badge state="asks">Needs you</Badge><Badge state="passed">Passed</Badge><Badge state="failed">Failed</Badge></div></Part>
      <Part name="Avatar"><div className="line"><Avatars names={['Ada Lovelace', 'Đỗ Văn An', 'Jo']} /><Avatars most={2} names={['Ada Lovelace', 'Minh Tran', 'Jo', 'Robert King III']} /></div></Part>
      <Part name="Separator"><div className="stack"><Separator /><Separator label="Older" /><div className="line">12 turns <Separator upright /> 1 failed</div></div></Part>
      <Part name="Loading"><Loading name="Reading…" /></Part>
      <Part name="Spinner, ThinkingLoader"><div className="stack"><Spinner label="Reconnecting…" /><Live first={0}>{(value, set) => <div className="line"><ThinkingLoader phase={['Thinking', 'Reads 4 files', 'Worked for 6 sec'][value]!} isOver={value === 2} /><Button kind="bare" label="Next" onPress={() => set((value + 1) % 3)} /></div>}</Live></div></Part>
      <Part name="ProgressTracker"><ProgressTracker name="Steps" steps={[{ text: 'Read the code', state: 'done' }, { text: 'Write the test', state: 'done' }, { text: 'Mend it', state: 'doing' }, { text: 'Look at it on a phone', state: 'open' }, { text: 'Measure', state: 'dropped', end: 'dropped' }]} /></Part>
      <Part name="ChangeSummary"><ChangeSummary name="What changed" than="This week" changes={[{ label: 'Tokens', change: '+6% than the week before', way: 'up' }, { label: 'Failed turns', change: 'Down to 3', way: 'down', tone: 'good' }, { label: 'Waiting for you', change: 'Up to 41 min', way: 'up', tone: 'bad' }]} /></Part>
      <Part name="CommentThread"><CommentThread about="web/parts/button.tsx:41" messages={[{ author: 'Ada Lovelace', at: minutesAgo(18), text: 'Call this what it does.' }, { author: 'Claude', at: minutesAgo(6), text: 'Renamed it, in 2 files.', sign: <Logo of="claude" size={20} /> }]} /></Part>
      <Part name="NotificationStack"><Live first={[{ id: 'a', badge: 'New', name: 'Version 0.3.0 is out', text: 'Start again to use it.' }, { id: 'b', name: 'No connection', text: 'Next try in 8 seconds.' }, { id: 'c', name: 'The disk is full' }]}>{(value, set) => <NotificationStack notices={value} onClose={(id) => set(value.filter((one) => one.id !== id))} />}</Live></Part>
      <Part name="TipsPanel"><Live first={['a']}>{(done, set) => <TipsPanel name="Tips" count={`${done.length}/2 tried`} onAct={(id) => set([...new Set([...done, id])])} tips={[{ id: 'a', name: 'Connect a phone', text: 'Scan the code to follow your chats from anywhere.', act: 'Show the code' }, { id: 'b', name: 'Call a preset', text: 'Type @ in the message box.', act: 'Try it' }].map((tip) => ({ ...tip, isDone: done.includes(tip.id) }))} />}</Live></Part>
      <Part name="Pagination"><Live first={2}>{(page, set) => <Pagination name="Pages" page={page} count={10} range={`${page * 25 - 24}–${Math.min(240, page * 25)} of 240`} before="Previous page" after="Next page" onPage={set} />}</Live></Part>
      <Part name="ScrollArea"><div className="low-box"><ScrollArea name="Lines">{Array.from({ length: 12 }, (_, at) => <p key={at}>Line {at + 1}</p>)}</ScrollArea></div></Part>
      <Part name="Rating"><Live first={4}>{(value, set) => <Rating name="How good was it" value={value} nameOf={(stars) => `${stars} of 5`} onChange={set} />}</Live></Part>
      <Part name="ReactionBar"><Live first={true}>{(isMine: boolean, set) => <ReactionBar name="Reactions" onPress={() => set(!isMine)} reactions={[{ id: 'like', name: 'Like', icon: Heart, count: isMine ? 12 : 11, isMine }, { id: 'comment', name: 'Comment', icon: MessageCircle, count: 3 }, { id: 'share', name: 'Share', icon: Repeat2, count: 0 }]} />}</Live></Part>
      <Part name="EmailDraft"><EmailDraft about="Renewal of the plan" file="quote.pdf" contacts={[{ name: 'Ada Lovelace', address: 'ada@example.com' }, { name: 'Jo', address: 'jo@example.com' }]} tones={[{ id: 'friendly', label: 'Friendly', text: 'Hi Ada, your plan renews on October 9. Tell me if you want more seats.' }, { id: 'short', label: 'Short', text: 'Your plan renews on October 9.' }]} words={{ to: 'To', message: 'Message', tone: 'Tone', discard: 'Discard', send: 'Send mail', undo: 'Undo', sent: (to) => `Sent to ${to}`, discarded: 'Discarded' }} onSend={none} onUndo={none} /></Part>
    </>
  );
}
