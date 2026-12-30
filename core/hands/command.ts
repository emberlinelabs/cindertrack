import { faultIn } from './files.ts';
import { Away, type Reach } from './reach.ts';
import { between, command as script } from './scripts.ts';

/** How a command ended. `late`: it took longer than it was given. */
export interface Ran {
  how: 'over' | 'stopped' | 'late';
  /** Null for one that was ended from here. */
  code: number | null;
}

/** What a command there begins with, asked for once (`system.ts`). */
export interface Shell {
  shell: string;
  environment: Record<string, string>;
}

/** After the end of a command: what still holds its output is something it left running. */
const lastWords = 300;
/** Longer than the script gives what it ends. */
const endsWithin = 8_000;

/** `shell`: null as long as it is not known. */
export function commandsOn(reach: Reach, root: string, shell: () => Shell | null) {
  return {
    /** Runs a line in the project's folder, or in `folder` of it. Rejects with `Away` when the line broke: then nobody knows how it went. `gone`: it is to end. */
    async run(line: string, { folder = '.', agreed = '', within, gone, heard }: { folder?: string; agreed?: string; within: number; gone: AbortSignal; heard(piece: Buffer): void }): Promise<Ran> {
      const its = shell();
      if (!its) throw new Away(`${reach.name()} is out of reach.`);
      const environment = Object.entries(its.environment).map(([name, value]) => `${name}=${value}`).filter((one) => !one.includes(between));
      const running = await reach.start(script, [root, folder, agreed, its.shell, environment.join(between), line]);
      let how: Ran['how'] = 'over';
      let said = '';
      let timer: NodeJS.Timeout | undefined;
      const { promise: isOver, resolve: over } = Promise.withResolvers<void>();
      const end = (why: Ran['how']) => () => {
        if (how !== 'over') return;
        how = why;
        running.in.end();
        timer = setTimeout(over, endsWithin);
      };
      const [stop, late] = [end('stopped'), setTimeout(end('late'), within)];
      const listen = () => {
        if (how !== 'over' || !/^ct-over \d+$/m.test(said)) return;
        clearTimeout(timer);
        timer = setTimeout(over, lastWords);
      };
      running.out.on('data', (piece: Buffer) => { heard(piece); listen(); });
      running.said.on('data', (piece: Buffer) => { said = (said + piece).slice(-8192); listen(); });
      gone.addEventListener('abort', stop, { once: true });
      if (gone.aborted) stop();
      try {
        const last = await Promise.race([isOver, running.over.catch((error: Error) => { if (how === 'over') throw new Away(error.message, true); })]);
        if (how !== 'over') return { how, code: null };
        const code = /^ct-over (\d+)$/m.exec(said)?.[1];
        if (code !== undefined) return { how, code: Number(code) };
        if (typeof last === 'number') throw faultIn(last, said);
        throw new Away('The connection has ended.', true);
      } finally {
        clearTimeout(late);
        clearTimeout(timer);
        gone.removeEventListener('abort', stop);
        running.drop();
      }
    },
  };
}
