/** `changed`: the file is another one on the disk; nothing is saved until the person chose. `failed`: the text is still here. */
export type SaveState = { is: 'saved' | 'edited' | 'saving' | 'changed' } | { is: 'failed'; text: string };

const waits = 800;

export type Saver = ReturnType<typeof createSaver>;

/** Saves one open file. `hash` is the version the text stands on, null for a file that is not on the disk. */
export function createSaver(parts: {
  hash: string | null;
  read(): string;
  /** Rejects with the code `changed` when the file is not the one of `hash` any more. */
  send(text: string, hash: string | null): Promise<{ hash: string }>;
  byItself(): boolean;
  tell(state: SaveState): void;
}) {
  const { read, send, byItself, tell } = parts;
  let { hash } = parts;
  let isEdited = false;
  let isHeld = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<boolean> | null = null;

  async function save(): Promise<boolean> {
    // What is typed while one is on its way goes with the next, on top of it.
    while (isEdited) {
      isEdited = false;
      tell({ is: 'saving' });
      try {
        ({ hash } = await send(read(), hash));
      } catch (error) {
        isEdited = true;
        isHeld = (error as { code?: string }).code === 'changed';
        tell(isHeld ? { is: 'changed' } : { is: 'failed', text: (error as Error).message });
        return false;
      }
    }
    tell({ is: 'saved' });
    return true;
  }

  /** At once, as when the file is left. True when nothing is unsaved after it. */
  async function now(): Promise<boolean> {
    clearTimeout(timer);
    if (isHeld) return false;
    if (!isEdited && !running) return true;
    running ??= save().finally(() => (running = null));
    return running;
  }

  return {
    /** The person changed the text. */
    typed(): void {
      isEdited = true;
      if (isHeld || running) return;
      tell({ is: 'edited' });
      clearTimeout(timer);
      if (byItself()) timer = setTimeout(now, waits);
    },
    now,
    isSafe: () => !isEdited && !running,
    /** Of the version on the disk that the text stands on. */
    hash: () => hash,
    /** Over the version of `hash`, which the person has seen. */
    keepMine(over: string | null): Promise<boolean> {
      hash = over;
      isHeld = false;
      isEdited = true;
      return now();
    },
    /** The text is now the one of the disk: chosen by the person, or because nothing was unsaved. */
    tookTheirs(version: string): void {
      hash = version;
      isHeld = false;
      isEdited = false;
      clearTimeout(timer);
      tell({ is: 'saved' });
    },
    end: () => clearTimeout(timer),
  };
}
