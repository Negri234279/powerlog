import { z } from 'zod'

import { MAX_SEGMENT_REST_SECONDS, MAX_SEGMENTS, SET_TECHNIQUES } from '../../../../shared/set-technique'
import { ModelAnswerRejection } from './model-answer'

const kind = z.enum(SET_TECHNIQUES)
const segment = {
    reps: z.number().int().min(1).max(100),
    // Models write 0 for "no pause"; that is what null means here.
    restSeconds: z
        .number()
        .int()
        .min(0)
        .max(MAX_SEGMENT_REST_SECONDS)
        .nullish()
        .transform((seconds) => seconds || null),
}

/** `technique` of a session set: the model prescribes kilos there. */
export const sessionTechniqueSchema = z
    .object({
        kind,
        segments: z
            .array(z.object({ ...segment, weightKg: z.number().positive().max(1000).nullish() }))
            .min(1)
            .max(MAX_SEGMENTS),
    })
    .nullish()

/** `technique` of a mesocycle set: a share of the main load, which we compute. */
export const mesocycleTechniqueSchema = z
    .object({
        kind,
        segments: z
            .array(z.object({ ...segment, loadPct: z.number().min(10).max(100).nullish() }))
            .min(1)
            .max(MAX_SEGMENTS),
    })
    .nullish()

/** A dropset that does not drop is not one: each segment must be lighter than the last. */
export function assertDropsDescend(where: string, loads: readonly (number | null | undefined)[]): void {
    const descends = loads.every((load, i) => i === 0 || (load != null && load < (loads[i - 1] ?? 0)))
    if (!descends) throw new ModelAnswerRejection(`the dropset in ${where} must get lighter on every segment`)
}

/** The rules both prompts share. `load` says how a segment's weight is given. */
export function techniqueRules(load: string): string {
    return `High-intensity techniques (optional):
- A set may carry a "technique": extra segments done right after its main reps. Use null for a normal set, which is
  what most sets should be.
- "kind" is one of: "dropset" (lighter weight, no pause), "rest_pause" (same weight, 10-20 s pauses), "myo_reps"
  (short mini-sets after an activation set, 5-15 s pauses), "cluster" (a heavy set split in blocks, 15-30 s pauses),
  "partials" (partial reps at failure) or "forced_reps" (assisted reps at failure, needs a partner).
- "segments" holds 1 to ${MAX_SEGMENTS}, NOT counting the main set: "reps", "restSeconds" before it (null for none) and ${load}
- Use them when the goal, the athlete's request or limited time justify it: usually on the last set of an accessory
  or machine lift, seldom on a heavy barbell compound, and not when the notes point to fatigue. A set with a
  technique still counts as one set.`
}
