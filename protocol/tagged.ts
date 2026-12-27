import { z } from 'zod';

/** One of several shapes that are told apart by their `type`. */
export const typed = <const T extends string, S extends z.core.$ZodLooseShape>(type: T, shape: S) => z.object({ type: z.literal(type), ...shape });

/** The same, told apart by their `kind`. */
export const kinded = <const T extends string, S extends z.core.$ZodLooseShape>(kind: T, shape: S) => z.object({ kind: z.literal(kind), ...shape });
