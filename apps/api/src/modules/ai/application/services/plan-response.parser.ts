import { z } from 'zod'

import type { PlanDraftSet } from '../../domain/entities/ai-plan-draft.entity'
import { ModelAnswerRejection, parseJsonObject } from './model-answer'
import { assertDropsDescend, sessionTechniqueSchema } from './technique-answer'

/** More than this per exercise reads as the model looping, not programming. */
const MAX_SETS_PER_EXERCISE = 8

const setSchema = z.object({
    // 0 is bodyweight; null leaves the load open.
    weightKg: z.number().min(0).max(1000).nullish(),
    reps: z.number().int().min(1).max(100).nullish(),
    rpe: z.number().min(1).max(10).nullish(),
    rir: z.number().int().min(0).max(10).nullish(),
    note: z.string().max(200).nullish(),
    technique: sessionTechniqueSchema,
})

const exerciseSchema = z.object({
    entryId: z.string().min(1),
    sets: z.array(setSchema).min(1).max(MAX_SETS_PER_EXERCISE),
})

const planSchema = z.object({
    rationale: z.string().min(1).max(4000),
    exercises: z.array(exerciseSchema).min(1),
})

export interface ParsedPlan {
    rationale: string
    sets: PlanDraftSet[]
}

/**
 * Turns the model's answer into a plan, or rejects it with a reason the model
 * can act on. The entry ids are checked against the ones the model was given:
 * it must program each exercise exactly once, and nothing else — a hallucinated
 * entry never gets as far as the database. Within an exercise the model owns
 * the set count (that is the point); positions are assigned by array order, so
 * it cannot fumble them either.
 */
export function parsePlanResponse(text: string, expectedEntryIds: readonly string[]): ParsedPlan {
    const result = planSchema.safeParse(parseJsonObject(text))
    if (!result.success) {
        const issue = result.error.issues[0]
        const path = issue?.path.join('.') || '(root)'
        throw new ModelAnswerRejection(`${path}: ${issue?.message ?? 'invalid'}`)
    }

    const expected = new Set(expectedEntryIds)
    const seen = new Set<string>()
    const sets: PlanDraftSet[] = []

    for (const exercise of result.data.exercises) {
        if (!expected.has(exercise.entryId)) {
            throw new ModelAnswerRejection(`"${exercise.entryId}" is not one of the given entryId values`)
        }
        if (seen.has(exercise.entryId)) {
            throw new ModelAnswerRejection(`exercise "${exercise.entryId}" was programmed twice`)
        }
        seen.add(exercise.entryId)

        exercise.sets.forEach((set, index) => {
            const rpe = set.rpe ?? null
            const rir = set.rir ?? null
            if (rpe !== null && rir !== null) {
                throw new ModelAnswerRejection(
                    `set ${index + 1} of "${exercise.entryId}" has both an rpe and an rir; give only one`,
                )
            }

            // Without a main weight there is nothing for the drops to be lighter than.
            if (set.technique?.kind === 'dropset' && set.weightKg != null) {
                assertDropsDescend(`set ${index + 1} of "${exercise.entryId}"`, [
                    set.weightKg,
                    ...set.technique.segments.map((segment) => segment.weightKg),
                ])
            }

            sets.push({
                entryId: exercise.entryId,
                order: index + 1,
                plannedWeightKg: set.weightKg ?? null,
                plannedReps: set.reps ?? null,
                rpe,
                rir,
                notes: set.note ?? null,
                technique: set.technique
                    ? {
                          kind: set.technique.kind,
                          segments: set.technique.segments.map((segment) => ({
                              plannedWeightKg: segment.weightKg ?? null,
                              plannedReps: segment.reps,
                              restSeconds: segment.restSeconds,
                          })),
                      }
                    : null,
            })
        })
    }

    const missing = expectedEntryIds.filter((entryId) => !seen.has(entryId))
    if (missing.length > 0) throw new ModelAnswerRejection(`${missing.length} exercise(s) were left unprogrammed`)

    return { rationale: result.data.rationale, sets }
}
