import { Refused } from '../goals/states.ts';

/** All the reasons for which something a person does to a chat can be refused. A client has words of its own for each. */
export type Code =
  | 'no-chat' | 'no-project' | 'no-agent' | 'no-row'
  /** The message does not wait (any more): it is on its way, was read, or was taken back. */
  | 'not-waiting'
  /** Somebody is changing the message on another page. */
  | 'being-changed'
  | 'ask-gone' | 'already-answered' | 'wrong-answer' | 'answer-first'
  /** It cannot be done while a turn runs. */
  | 'busy'
  /** Messages wait there that the person has stopped: they are asked first. */
  | 'held'
  /** What it was meant for is over, and it must not hit what came after. */
  | 'moved-on'
  /** Another device has written there since. These words were put aside, and the box is to show the newer ones. */
  | 'older-draft'
  /** This agent, or this CinderTrack, has no way to do it. */
  | 'cannot'
  /** No name came for a chat. */
  | 'unnamed'
  /** Going back with the files: the person has not seen what that does, or it is not what they saw any more. */
  | 'see-first' | 'files-changed'
  /** A chat that was begun in the agent's own program: somebody else has taken it over already. */
  | 'taken-over'
  /** It cannot be deleted: it was not put away before, or its worktree holds work that is nowhere else. */
  | 'not-archived' | 'has-work'
  | 'empty' | 'bad-id' | 'strange-file' | 'too-many-files' | 'too-large'
  | 'closing';

export function refuse(code: Code, text: string): never {
  throw new Refused(code, text);
}
