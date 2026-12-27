// What the core says of a project's files. Plain types: it is the core that says it, and a folder of thousands is not checked name by name.

/** `opens`: it leads to something inside the project. */
export type Link = { to: string; opens: boolean } | null;
/** Of a link: what it leads to. `other`: a pipe, a device, or a link that opens nothing. */
export type Kind = 'folder' | 'file' | 'other';

export interface Entry {
  name: string;
  path: string;
  kind: Kind;
  ignored: boolean;
  link: Link;
}
/** `count` are all there are, `entries` a part of them. */
export interface Folder {
  path: string;
  count: number;
  entries: Entry[];
}

/** From and to of what was found, as JavaScript counts a string. */
export type Mark = [from: number, to: number];

export interface NameHit {
  path: string;
  kind: 'file' | 'folder';
  marks: Mark[];
}

/** `text` is a piece of the line, `marks` say where in it the hits stand, `column` where the first one stands in the whole line. */
export interface TextHit {
  path: string;
  line: number;
  column: number;
  text: string;
  marks: Mark[];
}
/** The last word. Only `all` means that there are no more; `no-program`: neither ripgrep nor Git is there to look. */
export interface SearchOver {
  over: 'all' | 'many' | 'time' | 'stopped' | 'no-program';
  by: 'rg' | 'git' | null;
}

/** `unknown`: shown as Windows-1252, which gives every byte a letter, and never written. */
export type Encoding = 'utf-8' | 'utf-8-bom' | 'utf-16le' | 'utf-16be' | 'unknown';

/** What was read, for the save that comes back with it. The content decides; time and size are for people. */
export interface Version {
  time: number;
  size: number;
  hash: string;
}
export type Media = 'picture' | 'sound' | 'film' | 'pdf';
export interface Text {
  text: string;
  encoding: Encoding;
}
/** `at` counts bytes from the beginning of the file. */
export type Spot = { line: number; at: number };
export type Opened = { path: string; outside: boolean; size: number; changedAt: number } & (
  | (Text & {
      kind: 'text';
      /** False also for a coding nobody can tell, for a part, and for what lies outside. */
      mayWrite: boolean;
      /** Null for a part. */
      version: Version | null;
      /** Null: this is all of it. Otherwise the line it begins with and where to go on; the same line again when one was cut. */
      part: { line: number; next: Spot | null } | null;
    })
  /** `source`: of an SVG, to be read or written like a text. */
  | { kind: Media; type: string; source: (Text & { mayWrite: boolean; version: Version }) | null }
  | { kind: 'other' }
);

/** What is in an archive, the first 10,000. `at`: a time without a zone, as it stands in there; a name that ends in "/" is a folder. */
export interface Packed {
  count: number;
  entries: { name: string; size: number; at: string | null; isLocked: boolean }[];
}
