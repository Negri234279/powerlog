import { z } from 'zod'

import type { CatalogExercise } from '../../../../shared/contracts/mesocycle-design-context'
import type { PlanDraftSet } from '../../domain/entities/ai-plan-draft.entity'
import { ModelAnswerRejection, parseJsonObject } from './model-answer'
import { assertDropsDescend, sessionTechniqueSchema } from './technique-answer'

/** More than this per exercise reads as the model looping, not programming. */
const MAX_SETS_PER_EXERCISE = 8
/** A whole session built from a request fits well within this. */
const MAX_ADDED_EXERCISES = 10

const setSchema = z.object({
    // 0 is bodyweight; null leaves the load open.
    weightKg: z.number().min(0).max(1000).nullish(),
    reps: z.number().int().min(1).max(100).nullish(),
    rpe: z.number().min(1).max(10).nullish(),
    rir: z.number().int().min(0).max(10).nullish(),
    note: z.string().max(200).nullish(),
    technique: sessionTechniqueSchema,
})

const setsSchema = z.array(setSchema).min(1).max(MAX_SETS_PER_EXERCISE)
const exerciseSchema = z.object({ entryId: z.string().min(1), sets: setsSchema })
const addedSchema = z.object({ slug: z.string().min(1), sets: setsSchema })

const planSchema = z.object({
    rationale: z.string().min(1).max(4000),
    exercises: z.array(exerciseSchema).default([]),
    added: z.array(addedSchema).max(MAX_ADDED_EXERCISES).nullish(),
})

/** A set before it is known which entry it will belong to. */
export type UnplacedSet = Omit<PlanDraftSet, 'entryId'>

/** An exercise brought into the session, already matched to the catalog. */
export interface ParsedAddition {
    exercise: CatalogExercise
    sets: UnplacedSet[]
}

export interface ParsedPlan {
    rationale: string
    sets: PlanDraftSet[]
    added: ParsedAddition[]
}

/** What the model may add from. Left out, it may not add anything. */
export interface AdditionScope {
    catalog: readonly CatalogExercise[]
    /** Exercises the session already has: those are programmed, never added again. */
    inSession: readonly string[]
}

/**
 * Turns the model's answer into a plan, or rejects it with a reason the model
 * can act on. The entry ids are checked against the ones the model was given:
 * it must program each exercise exactly once, and nothing else — a hallucinated
 * entry never gets as far as the database. Within an exercise the model owns
 * the set count (that is the point); positions are assigned by array order, so
 * it cannot fumble them either.
 *
 * Exercises it adds are matched to the catalog the same way: by a slug it was
 * given, or not at all.
 */
export function parsePlanResponse(
    text: string,
    expectedEntryIds: readonly string[],
    additions?: AdditionScope,
): ParsedPlan {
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

        const placed = toDraftSets(exercise.entryId, exercise.sets)
        sets.push(...placed.map((set) => ({ entryId: exercise.entryId, ...set })))
    }

    const missing = expectedEntryIds.filter((entryId) => !seen.has(entryId))
    if (missing.length > 0) throw new ModelAnswerRejection(`${missing.length} exercise(s) were left unprogrammed`)

    const added = matchAdditions(result.data.added ?? [], additions)
    if (sets.length === 0 && added.length === 0) throw new ModelAnswerRejection('the plan has no exercises')

    return { rationale: result.data.rationale, sets, added }
}

function matchAdditions(added: readonly z.infer<typeof addedSchema>[], scope?: AdditionScope): ParsedAddition[] {
    if (added.length > 0 && !scope) throw new ModelAnswerRejection('nobody asked for new exercises; leave "added" out')

    const bySlug = new Map(scope?.catalog.map((exercise) => [exercise.slug, exercise]))
    const inSession = new Set(scope?.inSession)
    const seen = new Set<string>()

    return added.map(({ slug, sets }) => {
        const exercise = bySlug.get(slug)
        if (!exercise) throw new ModelAnswerRejection(`"${slug}" is not a slug from the catalog`)
        if (inSession.has(exercise.exerciseId)) {
            throw new ModelAnswerRejection(`"${slug}" is already in the session; it cannot be in "added"`)
        }
        if (seen.has(slug)) throw new ModelAnswerRejection(`"${slug}" was added twice`)
        seen.add(slug)

        return { exercise, sets: toDraftSets(slug, sets) }
    })
}

/** `where` names the exercise in the reason a set is sent back with. */
function toDraftSets(where: string, sets: readonly z.infer<typeof setSchema>[]): UnplacedSet[] {
    return sets.map((set, index) => {
        const rpe = set.rpe ?? null
        const rir = set.rir ?? null
        if (rpe !== null && rir !== null) {
            throw new ModelAnswerRejection(`set ${index + 1} of "${where}" has both an rpe and an rir; give only one`)
        }

        // Without a main weight there is nothing for the drops to be lighter than.
        if (set.technique?.kind === 'dropset' && set.weightKg != null) {
            assertDropsDescend(`set ${index + 1} of "${where}"`, [
                set.weightKg,
                ...set.technique.segments.map((segment) => segment.weightKg),
            ])
        }

        return {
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
        }
    })
}
