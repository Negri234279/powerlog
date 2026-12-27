import { sql } from 'drizzle-orm'

import { workoutSets } from '../schema/workout-sets.schema'

/** Kilos and reps of a performed set, extra segments included (dropsets and the like). */
export const setVolumeKg = sql`(${workoutSets.weightKg} * ${workoutSets.reps} + ${workoutSets.extraVolumeKg})`
export const setReps = sql`(${workoutSets.reps} + ${workoutSets.extraReps})`
