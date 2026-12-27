import { and, eq, isNotNull, or, sql } from 'drizzle-orm'

import { exercises } from '../schema/exercises.schema'
import { workoutSets } from '../schema/workout-sets.schema'

/**
 * A set that was performed: it has reps, and a weight unless the lift is done with
 * bodyweight, where athletes leave the weight blank. Needs `exercises` joined.
 */
export const isPerformedSet = and(
    isNotNull(workoutSets.reps),
    or(isNotNull(workoutSets.weightKg), eq(exercises.equipment, 'bodyweight')),
)

/** The weight of a performed set: blank on a bodyweight lift is no added load. */
export const performedWeightKg = sql`coalesce(${workoutSets.weightKg}, 0)`
