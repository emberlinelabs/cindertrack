import './desktop.css';

/** How the desktop app stands to a newer version of itself. */
export interface AppUpdate {
  /** Whether a newer one is fetched without a press. */
  byItself: boolean;
  /** Whether agents and terminals end when it takes over. */
  endsWork: boolean;
  /** `share`: from 0 to 1. `why`: only with `failed`. */
  next: { version: string; step: 'waits' | 'fetching' | 'ready' | 'failed'; share: number; why: string | null } | null;
}

/** What the window of the desktop app does for its page (`desktop/preload.ts`). Each answers only the page of the core itself. */
export interface Desktop {
  /** A code that lets this page in, once: whoever sits at the window needs none from another device. */
  signIn(): Promise<string>;
  /** A note of the system. `place`: the address within the app that a press on it opens. */
  notify(note: { title: string; body: string; place?: string }): Promise<void>;
  /** The number on the icon; 0 takes it away. The window sets it to what waits by itself. */
  count(count: number): Promise<void>;
  /** Whether the app itself rings while its window is not in front; with a word it is changed. A window of before does not know it. */
  rings?(on?: boolean): Promise<boolean>;
  /** The newer version of the app itself. A window of before does not know it, and null: this one cannot bring it by itself. */
  update?(wish?: 'fetch' | 'restart' | 'by-itself' | 'by-hand'): Promise<AppUpdate | null>;
  /** Shows a folder or a file in the Finder, the Explorer or what this system has. Nothing is opened or started. */
  openFolder(path: string): Promise<void>;
  /** Opens a screen of an agent in the person's browser and lets that in. `place`: its address within the app. A window of before does not know it. */
  openInBrowser?(place: string): Promise<void>;
  /** The system's own dialog. Null: none was chosen. */
  chooseFolder(): Promise<string | null>;
}

/** Null in a browser. */
export const desktop: Desktop | null = (window as { cindertrack?: Desktop }).cindertrack ?? null;
