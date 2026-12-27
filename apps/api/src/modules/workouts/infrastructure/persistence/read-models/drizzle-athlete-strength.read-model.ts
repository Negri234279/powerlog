import { Inject, Injectable } from '@nestjs/common'
import { and, eq, isNotNull, sql } from 'drizzle-orm'

import { type Database, DRIZZLE } from '../../../../../database/database.module'
import {
    type AthleteStrengthRow,
    AthleteStrengthReadModel,
} from '../../../application/ports/athlete-strength.read-model'
import { exercises } from '../schema/exercises.schema'
import { workoutExerciseEntries } from '../schema/workout-exercise-entries.schema'
import { workoutSessions } from '../schema/workout-sessions.schema'
import { workoutSets } from '../schema/workout-sets.schema'

/** How far back from a lift's last session its best mark still counts. */
const RECENT = sql`interval '8 weeks'`
/** A session this far above every other one is a typing mistake, not a record. */
const TYPO_FACTOR = 1.5

@Injectable()
export class DrizzleAthleteStrengthReadModel extends AthleteStrengthReadModel {
    constructor(@Inject(DRIZZLE) private readonly db: Database) {
        super()
    }

    async forUser(userId: string, limit: number): Promise<AthleteStrengthRow[]> {
        const performedAt = workoutSessions.performedAt
        // `mapWith` runs the column's own driver mapper: a raw `max()` comes back
        // from pg as a timestamp string, not a Date.
        const lastSessionAt = sql`max(max(${performedAt})) over (partition by ${exercises.id})`.mapWith(performedAt)
        const perSession = this.db
            .select({
                slug: exercises.slug,
                performedAt: sql`max(${performedAt})`.mapWith(performedAt).as('session_at'),
                e1rmKg: sql`max(${workoutSets.e1rmKg})`.mapWith(Number).as('session_e1rm_kg'),
                lastTrainedAt: lastSessionAt.as('last_trained_at'),
            })
            .from(workoutSets)
            .innerJoin(workoutExerciseEntries, eq(workoutExerciseEntries.id, workoutSets.entryId))
            .innerJoin(workoutSessions, eq(workoutSessions.id, workoutExerciseEntries.sessionId))
            .innerJoin(exercises, eq(exercises.id, workoutExerciseEntries.exerciseId))
            .where(
                and(
                    eq(workoutSessions.userId, userId),
                    eq(workoutSessions.status, 'completed'),
                    isNotNull(workoutSets.e1rmKg),
                ),
            )
            .groupBy(exercises.id, workoutSessions.id)
            .as('per_session')

        const rows = await this.db
            .select()
            .from(perSession)
            .where(sql`${perSession.performedAt} >= ${perSession.lastTrainedAt} - ${RECENT}`)

        const lifts = new Map<string, { lastTrainedAt: Date; marks: number[] }>()
        for (const { slug, lastTrainedAt, e1rmKg } of rows) {
            const lift = lifts.get(slug) ?? { lastTrainedAt, marks: [] }
            lift.marks.push(e1rmKg)
            lifts.set(slug, lift)
        }

        return [...lifts]
            .map(([slug, { lastTrainedAt, marks }]) => ({ slug, e1rmKg: bestMark(marks), lastTrainedAt }))
            .sort((a, b) => b.lastTrainedAt.getTime() - a.lastTrainedAt.getTime())
            .slice(0, limit)
    }
}

function bestMark(marks: number[]): number {
    const [best = 0, second = best] = marks.sort((a, b) => b - a)

    return best > second * TYPO_FACTOR ? second : best
}
