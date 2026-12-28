import type { AddedExercise } from '../../../../shared/contracts/session-plan-applier'
import type { SessionPlanContext } from '../../../../shared/contracts/session-plan-context'
import type { PlanDraftSet } from '../../domain/entities/ai-plan-draft.entity'
import type { IdGenerator } from '../ports/id-generator.port'
import type { ParsedPlan } from './plan-response.parser'

/**
 * Whether there is something to program: exercises, or an empty session and a
 * request to fill it from. An entry that is not in the session never counts.
 */
export function canBeProgrammed(
    context: SessionPlanContext | null,
    ask: { entryId?: string | null; hasRequest: boolean },
): context is SessionPlanContext {
    if (!context) return false

    return context.exercises.length > 0 || (!ask.entryId && ask.hasRequest)
}

/** Gives the exercises the model added the entry ids they will have in the session. */
export function toDraftPlan(
    plan: ParsedPlan,
    ids: IdGenerator,
): { sets: PlanDraftSet[]; addedExercises: AddedExercise[] } {
    const added = plan.added.map(({ exercise, sets }) => {
        const entryId = ids.uuid()

        return {
            exercise: { entryId, exerciseId: exercise.exerciseId },
            sets: sets.map((set) => ({ entryId, ...set })),
        }
    })

    return {
        sets: [...plan.sets, ...added.flatMap(({ sets }) => sets)],
        addedExercises: added.map(({ exercise }) => exercise),
    }
}
