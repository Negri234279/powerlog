import type { PrescribedTechnique } from '../../../shared/contracts/prescribed-technique'
import type { PlanDraftSet } from './entities/ai-plan-draft.entity'
import { prescribeLoad, roundToIncrement } from './load-calculator'

/** What each drop keeps of the weight before it. */
const DROP = 0.8

type Loadable = Omit<PlanDraftSet, 'entryId'>

/**
 * The kilos for an exercise the athlete asked to add. Its history is not in the
 * prompt, only its estimated max, so the weight is worked out here rather than
 * by the model. A weight already there was named by the athlete and stands; with
 * no record of the lift it stays open instead of being guessed.
 */
export function withAddedLoads<S extends Loadable>(sets: readonly S[], equipment: string, e1rmKg: number | null): S[] {
    return sets.map((set) => {
        if (set.plannedWeightKg !== null || set.plannedReps === null) return set
        const plannedWeightKg = prescribeLoad({ e1rmKg, reps: set.plannedReps, rpe: set.rpe, rir: set.rir, equipment })

        return { ...set, plannedWeightKg, technique: withDrops(set.technique, plannedWeightKg, equipment) }
    })
}

function withDrops(
    technique: PrescribedTechnique | null,
    mainKg: number | null,
    equipment: string,
): PrescribedTechnique | null {
    if (technique?.kind !== 'dropset' || mainKg === null) return technique

    return {
        ...technique,
        segments: technique.segments.map((segment, index) => ({
            ...segment,
            plannedWeightKg: roundToIncrement(mainKg * DROP ** (index + 1), equipment),
        })),
    }
}
