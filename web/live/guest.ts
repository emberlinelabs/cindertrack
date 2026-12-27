import { HouseSchema, type House } from '../../protocol/services.ts';
import { useAnswer } from './answers.ts';

/** Null: this is the owner's own CinderTrack, or it has not said yet. What belongs to the computer is not shown to a guest: their core has no answer for it. */
export const useGuest = (): House['guest'] => useAnswer(HouseSchema, '/api/house').value?.guest ?? null;
