import { actOf, isHeld, isOver, kindOf, type Figure } from './figures.ts';
import type { Drawing, Kid, Room } from './stage.ts';

/** One that began so short a time ago is seen to come, though the picture was opened after it. */
const isFresh = 4_000;
/** So much of what it was at is kept, for a picture that shows it. */
const mostHeard = 24;

interface Part extends Kid {
  /** What is under way for it, one after the other. */
  turn: Promise<unknown>;
  isBusy: number;
  /** The act that is shown, and when it was. */
  shown: string;
  shownAt: number;
  timer: ReturnType<typeof setTimeout> | undefined;
}

/** Tells a drawing what happened, out of how things stand now and stood before. Nothing here runs while nothing changes. */
export function createPlay(drawing: Drawing) {
  const parts = new Map<string, Part>();
  /** All that were told of last, also those without a line. */
  let last = new Map<string, Figure>();
  let isFirst = true;
  let isEnded = false;

  /** One after the other, each as things stood when it happened. What fails to be drawn holds up nothing. */
  const then = (part: Part, does: (kid: Kid) => Promise<unknown>, isOfAll = false) => {
    const kid = { ...part };
    const isGone = () => isEnded || parts.get(part.figure.key) !== part;
    part.isBusy += 1;
    part.turn = part.turn.then(() => (isGone() ? undefined : does(kid))).catch(() => {}).then(() => {
      part.isBusy -= 1;
      if (isGone()) return;
      drawing.stand(part);
      look(part);
      if (isOfAll && [...last.values()].every(isOver) && [...parts.values()].every(({ isBusy }) => isBusy === 0)) drawing.end();
    });
  };
  function show(part: Part): void {
    part.shown = actOf(part.figure);
    part.shownAt = Date.now();
    part.heard = [...part.heard, kindOf(part.figure)].slice(-mostHeard);
    drawing.act(part);
  }
  /** However much it does, it is not shown more often than `rest`; what came last is shown in any case. A moment without an act is no thought yet. */
  function look(part: Part): void {
    if (part.timer !== undefined || part.isBusy > 0 || part.figure.is !== 'working' || actOf(part.figure) === part.shown) return;
    const left = Math.max(part.shownAt + drawing.rest - Date.now(), kindOf(part.figure) === 'think' ? drawing.rest : 0);
    if (left <= 0) return show(part);
    part.timer = setTimeout(() => {
      part.timer = undefined;
      if (isEnded || part.isBusy > 0 || part.figure.is !== 'working' || actOf(part.figure) === part.shown) return;
      show(part);
    }, left);
  }

  return {
    /** `heights`: the middle of the line of each. One without a line is not drawn. */
    update(figures: Figure[], room: Room, heights: ReadonlyMap<string, number>): void {
      const before = last;
      last = new Map(figures.map((figure) => [figure.key, figure]));
      const [came, turned, went]: [Part[], [Part, Figure][], [Part, Figure][]] = [[], [], []];
      const seen = new Set<string>();
      for (const figure of figures) {
        const y = heights.get(figure.key);
        if (y === undefined) continue;
        seen.add(figure.key);
        const known = parts.get(figure.key);
        if (known) {
          if (known.figure.is !== figure.is) turned.push([known, known.figure]);
          Object.assign(known, { figure, y });
        } else {
          const part: Part = { figure, y, from: null, heard: [], turn: Promise.resolve(), isBusy: 0, shown: actOf(figure), shownAt: 0, timer: undefined };
          if (kindOf(figure) !== 'think') part.heard = [kindOf(figure)];
          parts.set(figure.key, part);
          came.push(part);
        }
      }
      for (const [key, part] of parts) if (!seen.has(key)) { parts.delete(key); clearTimeout(part.timer); went.push([part, part.figure]); part.figure = last.get(key) ?? part.figure; }
      for (const part of parts.values()) part.from = parts.get(part.figure.of ?? '') ?? null;

      drawing.place(room, [...parts.values()], figures);
      // A line that is only folded away, or out again, is no news of its agent.
      for (const [part, was] of went) void drawing.leave(part, !isOver(was) && (!last.has(part.figure.key) || isOver(part.figure))).catch(() => {});
      for (const part of came) {
        const { figure } = part, was = before.get(figure.key);
        const isNew = isFirst ? figure.since !== null && Date.now() - figure.since < isFresh : !was || isOver(was);
        if (isNew && !isOver(figure)) then(part, (kid) => drawing.come(kid));
        else drawing.stand(part);
      }
      for (const [part, was] of turned) {
        const { figure } = part;
        if (isOver(figure)) then(part, (kid) => drawing.done(kid), true);
        else if (isHeld(figure) && !isHeld(was)) then(part, (kid) => drawing.ask(kid));
        else if (isHeld(was) && !isHeld(figure)) then(part, (kid) => drawing.answer(kid));
        else drawing.stand(part);
      }
      for (const part of parts.values()) look(part);
      isFirst = false;
    },
    close(): void {
      isEnded = true;
      for (const part of parts.values()) clearTimeout(part.timer);
      parts.clear();
    },
  };
}
export type Play = ReturnType<typeof createPlay>;
