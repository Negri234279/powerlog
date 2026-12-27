import { Inject, Injectable } from '@nestjs/common'
import { and, eq, gte, isNotNull, lt, sql } from 'drizzle-orm'

import { type Database, DRIZZLE } from '../../../../../database/database.module'
import { MuscleVolumeReadModel, type MuscleVolumeRow } from '../../../application/ports/muscle-volume.read-model'
import { exercises } from '../schema/exercises.schema'
import { workoutExerciseEntries } from '../schema/workout-exercise-entries.schema'
import { workoutSessions } from '../schema/workout-sessions.schema'
import { workoutSets } from '../schema/workout-sets.schema'

const WEEK_MS = 7 * 86_400_000
const USUAL_WEEKS = 4

@Injectable()
export class DrizzleMuscleVolumeReadModel extends MuscleVolumeReadModel {
    constructor(@Inject(DRIZZLE) private readonly db: Database) {
        super()
    }

    async forUser({ userId, before }: { userId: string; before: Date }): Promise<MuscleVolumeRow[]> {
        const weekAgo = new Date(before.getTime() - WEEK_MS)
        const since = new Date(weekAgo.getTime() - USUAL_WEEKS * WEEK_MS)

        const rows = await this.db
            .select({
                muscle: exercises.primaryMuscle,
                recent: sql`count(*) filter (where ${gte(workoutSessions.performedAt, weekAgo)})`.mapWith(Number),
                earlier: sql`count(*) filter (where ${lt(workoutSessions.performedAt, weekAgo)})`.mapWith(Number),
                firstAt: sql`min(${workoutSessions.performedAt})`.mapWith(workoutSessions.performedAt),
            })
            .from(workoutSets)
            .innerJoin(workoutExerciseEntries, eq(workoutExerciseEntries.id, workoutSets.entryId))
            .innerJoin(workoutSessions, eq(workoutSessions.id, workoutExerciseEntries.sessionId))
            .innerJoin(exercises, eq(exercises.id, workoutExerciseEntries.exerciseId))
            .where(
                and(
                    eq(workoutSessions.userId, userId),
                    eq(workoutSessions.status, 'completed'),
                    gte(workoutSessions.performedAt, since),
                    lt(workoutSessions.performedAt, before),
                    isNotNull(workoutSets.weightKg),
                    isNotNull(workoutSets.reps),
                ),
            )
            .groupBy(exercises.primaryMuscle)

        // Someone who started two weeks ago has two weeks of habit, not four.
        const firstAt = Math.min(...rows.map((row) => row.firstAt.getTime()))
        const weeks = Math.min(USUAL_WEEKS, Math.max(1, Math.ceil((weekAgo.getTime() - firstAt) / WEEK_MS)))
        const hasHabit = firstAt < weekAgo.getTime()

        return rows.map(({ muscle, recent, earlier }) => ({
            muscle,
            last7Days: recent,
            usualPerWeek: hasHabit ? Math.round((earlier / weeks) * 10) / 10 : null,
        }))
    }
}
