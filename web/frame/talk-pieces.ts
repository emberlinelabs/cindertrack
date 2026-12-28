// The talk with all that belongs to it: one file, that comes after the list on a phone and beside it elsewhere (`pieces.tsx`).
export { Asks } from '../chat/ask-card.tsx';
export { Queued } from '../chat/queue.tsx';
export { QuotesHere } from '../chat/quote.tsx';
export { AsReply } from '../chat/reply.tsx';
export { Transcript } from '../chat/transcript.tsx';
export { GoalMention } from '../goals/goal-line.tsx';
export { GoalBody } from '../goals/goal-page.tsx';
export { GoalMenu } from '../goals/goal-menu.tsx';
export { LandBar } from '../goals/land-bar.tsx';
export { ChatGoals } from '../goals/panel.tsx';
export { AllGoals } from '../list/all-goals.tsx';
export { GoalOnTrack, Track } from '../layouts/track.tsx';
// They share their texts (`texts-apart.mjs`), and a page that begins with a chat fetches both at once.
export * from './press-pieces.ts';
