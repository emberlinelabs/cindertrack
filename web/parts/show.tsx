// Every part in every state, to be looked at: /parts/show.html?look=day|night&layout=inline|beside&shape=affect&palette=affect&app=&code=<font>
import { Archive, Copy, Ellipsis, Folder, PanelRight, Pencil, Plus, Trash2, WifiOff } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { faces, familyOf, wear, type Layout, type Look, type Palette } from '../frame/look.ts';
import type { Shape } from '../frame/shape.ts';
import { setLanguage, share, wantWords } from '../words/words.ts';
import { AskMore } from './ask-more.tsx';
import { AskedText } from './asked-text.tsx';
import { Button } from './button.tsx';
import { Choice } from './choice.tsx';
import { Code } from './code.tsx';
import { Counts } from './counts.tsx';
import { Dialog } from './dialog.tsx';
import { Field } from './field.tsx';
import { Fold } from './fold.tsx';
import { Fuse } from './fuse.tsx';
import { Logo } from './logo.tsx';
import { Mark, type MarkState } from './mark.tsx';
import { Menu, type MenuItem } from './menu.tsx';
import { ShareBar } from './share-bar.tsx';
import { Split } from './split.tsx';
import { Notice } from './notice.tsx';
import { Options } from './options.tsx';
import { KeptWords, OwnWords } from './own-words.tsx';
import { PageTabs } from './page-tabs.tsx';
import { Row } from './row.tsx';
import { HoldButton } from './hold-button.tsx';
import { Switch } from './switch.tsx';
import { MoreParts } from './show-more.tsx';
import '../layouts/parts.css';
import './show.css';

const marks: Record<MarkState, string> = {
  asks: 'needs you', ready: 'to review', working: 'working', done: 'done', passed: 'passed', unchecked: 'unchecked', failed: 'failed', queued: 'queued',
};
const sample = `export function tick(now: number) {
  // a touch starts it again
  const REST_AFTER = 60_000;
  if (now - last > REST_AFTER) return stop('sleep');
  return new Clock(now);
}`;
const later = () => new Promise<void>((done) => setTimeout(done, 1200));
const models: MenuItem[] = ['Opus 5.6', 'Sonnet 5.6', 'Haiku 5', 'Fable 5', 'Opus 5.5', 'Sonnet 5.5', 'GPT-6', 'GPT-6 mini', 'Gemini 4 Neon', 'Gemini Helium', 'Grok 5', 'DeepSeek V4.1'].map((label, index) => ({
  label, fact: `${index + 1}.2%`, icon: <Logo of={['claude', 'claude', 'claude', 'claude', 'claude', 'claude', 'codex', 'codex', 'gemini', 'antigravity', 'grok', 'dsh'][index]!} />, on: index === 0, onPress: () => {},
}));
const committers: MenuItem[] = [
  { label: 'CinderTrack commits', about: 'One commit, named after the goal. Costs nothing', on: true },
  { label: 'Claude commits', about: 'In its own words and parts. Takes a turn', on: false },
];
const acts: (MenuItem | 'line')[] = [
  { label: 'Rename', icon: Pencil, fact: 'F2', onPress: () => {} },
  { label: 'Copy the path of the folder being worked in', icon: Copy, onPress: () => {} },
  { label: 'Archive chat', icon: Archive, onPress: () => {} },
  'line',
  { label: 'Delete chat', icon: Trash2, danger: true, onPress: () => {} },
];

const answers = [{ id: 'a', label: 'Wait for the tests, then merge into main, push to GitHub and clear the worktree away' }, { id: 'b', label: 'Merge now', note: 'You run the tests yourself.' }, { id: 'c', label: 'Not yet' }];
const Part = ({ name, low, children }: { name: string; low?: boolean; children: ReactNode }) => <section data-low={low || undefined}><h2>{name}</h2>{children}</section>;
const Line = ({ children }: { children: ReactNode }) => <div className="line">{children}</div>;

function Show() {
  const [open, setOpen] = useState(false);
  const [folded, setFolded] = useState(true);
  const [level, setLevel] = useState('saver');
  const [tab, setTab] = useState('This device');
  const [look, setLook] = useState('night');
  const [on, setOn] = useState(true);
  const [text, setText] = useState('8');
  return (
    <main className="show">
      <Part name="Mark">
        <Line>{Object.entries(marks).map(([state, word]) => <span className="contents" key={state}><Mark state={state as MarkState} /><span>{word}</span></span>)}</Line>
      </Part>
      <Part name="Logo">
        <Line>{['claude', 'codex', 'gemini', 'pi', 'antigravity', 'cursor', 'dsh', 'grok', 'opencode', 'scripted'].map((of) => <Logo key={of} of={of} />)}</Line>
        <Line>{['claude', 'codex', 'gemini', 'pi', 'antigravity', 'cursor', 'dsh', 'grok', 'opencode', 'scripted'].map((of) => <Logo key={of} of={of} size={20} />)}</Line>
      </Part>
      <Part name="Fuse">
        <div className="cord">cache left for 52 min<Fuse left={0.87} /></div>
        <div className="cord">6 min left<Fuse left={0.1} /></div>
        <div className="cord">working<Fuse working /></div>
        <div className="cord">working<Fuse working left={0.4} /></div>
        <div className="cord">cold<Fuse /></div>
        <div className="cord">down to the message box<Fuse working down /></div>
      </Part>
      <Part name="Button">
        <Line><Button label="Keep it as it is" onPress={() => {}} /><Button kind="bare" label="Other answer…" onPress={() => {}} /><Button kind="main" label="Merge and push" hint="⌘⏎" onPress={later} /></Line>
        <Line><Button label="Refuse" hint="esc" onPress={() => {}} /><Button icon={Plus} label="New chat" onPress={later} /><Button label="Commit…" hint="Commit the chosen files, without a push" onPress={() => {}} /></Line>
        <Line><Button off label="Cannot be pressed" /><Button off kind="bare" label="Bare" /><Button off kind="main" label="Merge and push" /></Line>
        <Line><Button busy="Committing" label="Commit" /><Button busy="Merging" kind="main" label="Merge and push" /></Line>
        <Line><Button icon={Folder} label="cindertrack" opens /><Button kind="bare" icon={<Logo of="claude" />} label="Opus 5.6" opens /><Button kind="bare" label="High" opens /></Line>
        <Line><Button icon={Copy} hint="Copy the answer" /><Button icon={Ellipsis} hint="More" /><Button icon={PanelRight} hint="Hide the side panel" on /><Button icon={PanelRight} hint="Off" off /></Line>
      </Part>
      <Part name="Row" low>
        <Row lead={<Logo of="claude" />} name="A smoother app" under={<><span>cindertrack</span><span>1 for you, 2 to review</span></>} end="6 min" href="#a" on />
        <Row lead={<Logo of="codex" />} name="A chat with a name far longer than the room there is for it" under={<><span>pulse-api</span><span>edits <code>metrics-cache-with-a-long-name.ts</code></span></>} end="8 min" href="#b" />
        <Row lead={<Mark state="ready" />} name="The fire ring runs evenly" end={<><span>1.2%</span><Menu button={<Button icon={Ellipsis} hint="More" />} items={acts} /></>} onPress={() => {}} />
        <Row name="Cannot be pressed" end="0.3%" />
      </Part>
      <Part name="Fold">
        <Fold name="Worked for 89 min 0 sec" sum={<Counts added={290} removed={50} />} open={!folded} onOpen={(is) => setFolded(!is)}><p>Read 12 files, edited 4 files, ran 6 commands.</p></Fold>
        <Fold name="Ran npm test" open onOpen={() => {}}><Code text="npm test" /></Fold>
      </Part>
      <Part name="Choice">
        <Line><Choice name="Colour" value={look} onChange={setLook} options={[{ value: 'day', label: 'Day' }, { value: 'night', label: 'Night' }, { value: 'computer', label: 'As the computer' }]} /></Line>
        <Line><Choice name="Agent" value={look} onChange={setLook} options={[{ value: 'day', label: 'Claude', icon: <Logo of="claude" /> }, { value: 'night', label: 'Codex', icon: <Logo of="codex" /> }, { value: 'computer', label: 'Pi', icon: <Logo of="pi" /> }]} /></Line>
        <Choice name="Level" value={level} onChange={setLevel} options={[
          { value: 'saver', label: 'Frugal', hint: 'Passing tests are enough, no other agent is called' }, { value: 'even', label: 'Balanced', hint: 'A large change is read again by another agent' }, { value: 'thorough', label: 'Thorough' },
        ]} />
      </Part>
      <Part name="Menu"><Line>
        <Menu button={<Button label="More…" />} items={acts} />
        {[true, false].map((isMain) => <Split key={String(isMain)} button={<Button {...(isMain && { kind: 'main' })} label="Merge into main and push" />} choose="Who commits" items={committers} />)}
        <Split button={<Button label="Merge into main and push" off />} choose="Who commits" items={committers} />
        <Menu button={<Button kind="bare" label="Opus 5.6" />} items={models} find />
        <Menu button={<Button kind="bare" label="Font" />} items={faces.filter((face) => face.for.includes('app')).map(({ id, name }) => ({ label: name, font: familyOf(id), on: id === 'geist', onPress: () => {} }))} />
        <Menu button={<Button kind="bare" label="Level: Thorough" />} items={models.slice(0, 3)} />
      </Line></Part>
      <Part name="PageTabs">
        <PageTabs name="Devices and people" tabs={['This device', 'Other computers', 'People'].map((label) => ({ href: `#${label}`, label, isOpen: label === tab }))} onOpen={(href) => setTab(decodeURI(href.slice(1)))} />
        <div className="narrow"><PageTabs name="In a narrow place" tabs={['Permissions of every agent', 'Tools and plugins', 'What agents may read', 'Keys'].map((label) => ({ href: `#${label}`, label, isOpen: label === 'Tools and plugins' }))} onOpen={() => {}} /></div>
      </Part>
      <Part name="Switch">
        <Switch label="Call another agent" hint="Another agent reads it again when the change is large" on={on} onChange={setOn} />
        <Switch label="Tell me when done" on={!on} onChange={(is) => setOn(!is)} />
        <Switch label="Helpers of Codex" on onChange={() => {}} off="Codex always calls them itself, they cannot be turned off here" />
      </Part>
      <Part name="Field"><div className="stack">
        <Field label="Name of this computer" value={text} onChange={setText} />
        <Field label="Stop to ask at" kind="number" step={5} least={0} most={100} unit="% of the week" value={text} onChange={setText} />
        <Field label="Code" kind="password" value="wrong" onChange={() => {}} wrong="This code has expired, get a new one on the computer" />
        <Field look="row" label="Command after a merge" note="Runs where the code has landed" value={text} onChange={setText} isKept />
        <Field look="row" label="Spend at most" unit="$" value="lots" onChange={() => {}} wrong="Enter an amount above 0" />
      </div></Part>
      <Part name="Notice"><div className="stack">
        <Notice level="info" onClose={() => {}}>There is a new version of this page</Notice>
        <Notice level="trouble" icon={WifiOff} name="No connection to this computer since 8:16 PM" answers={<Button label="Reconnect now" />}>You are looking at an old copy. The app reconnects by itself, next in 8 seconds. The agents on the computer go on.</Notice>
        <Notice level="trouble">Could not save: the disk is full (ENOSPC). What you wrote is still here.</Notice>
      </div></Part>
      <Part name="AskedText"><AskedText text="Three things are done on the branch, and the tests pass. What do you want me to do next?" /><AskedText text="Which colour?" /></Part>
      <Part name="Options">
        <Options about="What next?" options={answers} due="a" advised={['a']} off={false} onPick={later}><KeptWords about="Another answer…" keptAs="show 3" off={false} onSend={later} /></Options>
        <Options about="Which one?" options={answers} chosen={['b']} off={false} onPick={() => {}} />
        <Options about="Which of them?" options={answers} chosen={['a', 'b']} many off={false} onPick={() => {}} />
        <Options about="Not now" options={answers} due="a" off onPick={later}><OwnWords label="Another answer…" value="Merge two of them" off canSend wrong="Connection lost, nothing was sent." onChange={() => {}} onSend={() => {}} /></Options>
        <OwnWords label="Token" secret value="not-a-real-token" off={false} canSend onChange={() => {}} onSend={() => {}} />
      </Part>
      <Part name="AskMore"><Line><AskMore about="Other answer…" keptAs="show 1" onSend={later} /><AskMore kind="plain" about="Ask for changes…" keptAs="show 2" onSend={async () => { throw new Error('Connection lost, your words are still here'); }} /></Line></Part>
      <Part name="HoldButton"><HoldButton label="Delete for good" hold="Hold to delete" onDone={() => {}} /></Part>
      <Part name="Dialog"><Button label="Drop this goal…" onPress={() => setOpen(true)} />
        <Dialog name="Drop “The fire ring runs evenly, without stutter”?" open={open} onClose={() => setOpen(false)} answers={<><Button label="Keep it" onPress={() => setOpen(false)} /><Button label="Drop and delete the worktree" onPress={() => setOpen(false)} /></>}>
          <p>The worktree <code>ring</code> has 4 files not committed. Once dropped they cannot be got back.</p>
        </Dialog>
      </Part>
      <Part name="ShareBar"><div className="stack">{[0, 0.02, 0.68, 1].map((value) => <span key={value}>{share(value)}<ShareBar value={value} aria-hidden /></span>)}</div></Part>
      <Part name="Code, Counts"><div className="stack"><Code text="node scripts/measure-frames.mjs --hz 120" /><Code text={sample} language="ts" /><span><Counts added={1290} removed={50} /></span></div></Part>
      <MoreParts />
    </main>
  );
}

const asked = new URLSearchParams(location.search);
wear({ layout: (asked.get('layout') ?? 'inline') as Layout, look: (asked.get('look') ?? 'computer') as Look, shape: (asked.get('shape') ?? 'cinder') as Shape, palette: (asked.get('palette') ?? 'cinder') as Palette, fonts: { app: asked.get('app') ?? '', code: asked.get('code') ?? '' } });
// A trial page has every text at once.
void wantWords(2);
await setLanguage('en');
createRoot(document.getElementById('root')!).render(<Show />);
