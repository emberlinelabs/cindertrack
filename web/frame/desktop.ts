import './desktop.css';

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
  /** Shows a folder or a file in the Finder, the Explorer or what this system has. Nothing is opened or started. */
  openFolder(path: string): Promise<void>;
  /** The system's own dialog. Null: none was chosen. */
  chooseFolder(): Promise<string | null>;
}

/** Null in a browser. */
export const desktop: Desktop | null = (window as { cindertrack?: Desktop }).cindertrack ?? null;
