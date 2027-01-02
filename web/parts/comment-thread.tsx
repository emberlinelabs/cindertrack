import type { ReactNode } from 'react';
import { moment } from '../words/words.ts';
import { Avatar } from './avatar.tsx';
import './comment-thread.css';

/** `sign`: the mark of an agent, where one wrote it. */
interface Said { author: string; at: number; text: string; sign?: ReactNode }

/** What was said about one thing, in its order. `about`: what it is, or the way there. `reply`: where one answers, if one can. */
export function CommentThread({ about, messages, reply }: { about: ReactNode; messages: Said[]; reply?: ReactNode }) {
  return (
    <div className="comment-thread">
      <header>{about}</header>
      <ol>
        {messages.map(({ author, at, text, sign }, index) => (
          <li key={index}>
            {sign ?? <Avatar name={author} />}
            <b><bdi>{author}</bdi></b>
            <time>{moment(at)}</time>
            <p className="wrote"><bdi>{text}</bdi></p>
          </li>
        ))}
      </ol>
      {reply && <footer>{reply}</footer>}
    </div>
  );
}
