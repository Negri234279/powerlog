import { Inject, Injectable } from '@nestjs/common'
import { and, desc, eq, ne, type SQL, sql } from 'drizzle-orm'

import { type Database, DRIZZLE } from '../../../../../database/database.module'
import {
    type ExerciseSessionHistoryFilter,
    ExerciseSessionHistoryReadModel,
    type ExerciseSessionHistoryRow,
    type ExerciseSessionHistorySet,
} from '../../../application/ports/exercise-session-history.read-model'
import type { WorkoutStatus } from '../../../domain/workout-status'
import { exercises } from '../schema/exercises.schema'
import { workoutExerciseEntries } from '../schema/workout-exercise-entries.schema'
import { workoutSessions } from '../schema/workout-sessions.schema'
import { workoutSets } from '../schema/workout-sets.schema'
import { isPerformedSet, performedWeightKg } from './performed-set'

@Injectable()
export class DrizzleExerciseSessionHistoryReadModel extends ExerciseSessionHistoryReadModel {
    constructor(@Inject(DRIZZLE) private readonly db: Database) {
        super()
    }

    async forExercise(filter: ExerciseSessionHistoryFilter): Promise<ExerciseSessionHistoryRow[]> {
        const conditions: SQL[] = [
            eq(workoutSessions.userId, filter.userId),
            eq(workoutSessions.status, 'completed'),
            eq(workoutExerciseEntries.exerciseId, filter.exerciseId),
        ]
        if (filter.excludeSessionId) conditions.push(ne(workoutSessions.id, filter.excludeSessionId))

        // One row per session, its performed sets folded into an ordered JSON array.
        // The inner joins drop sessions/entries without logged sets, so GROUP BY +
        // LIMIT counts *sessions* directly (no fan-out over sets).
        const sets = sql<ExerciseSessionHistorySet[]>`json_agg(json_build_object(
            'plannedWeightKgMin', ${workoutSets.plannedWeightKgMin},
            'plannedWeightKgMax', ${workoutSets.plannedWeightKgMax},
            'plannedRepsMin', ${workoutSets.plannedRepsMin},
            'plannedRepsMax', ${workoutSets.plannedRepsMax},
            'weightKg', ${performedWeightKg},
            'reps', ${workoutSets.reps},
            'rpe', ${workoutSets.rpe},
            'rir', ${workoutSets.rir},
            'e1rmKg', ${workoutSets.e1rmKg},
            'outcome', ${workoutSets.outcome},
            'notes', ${workoutSets.notes},
            'technique', ${workoutSets.technique}
        ) order by ${workoutExerciseEntries.order}, ${workoutSets.order})`

        // The same exercise can appear as several entries in one session, so the
        // distinct entry notes are joined instead of an arbitrary one being picked.
        const exerciseNotes = sql<
            string | null
        >`nullif(string_agg(distinct ${workoutExerciseEntries.notes}, ' · '), '')`

        const rows = await this.db
            .select({
                sessionId: workoutSessions.id,
                performedAt: workoutSessions.performedAt,
                status: workoutSessions.status,
                // Functionally dependent on the grouped primary key, so Postgres
                // accepts it without an aggregate.
                sessionNotes: workoutSessions.notes,
                exerciseNotes,
                sets,
            })
            .from(workoutSessions)
            .innerJoin(workoutExerciseEntries, eq(workoutExerciseEntries.sessionId, workoutSessions.id))
            .innerJoin(workoutSets, eq(workoutSets.entryId, workoutExerciseEntries.id))
            .innerJoin(exercises, eq(exercises.id, workoutExerciseEntries.exerciseId))
            .where(and(isPerformedSet, ...conditions))
            .groupBy(workoutSessions.id)
            .orderBy(desc(workoutSessions.performedAt), desc(workoutSessions.id))
            .limit(filter.limit)
            .offset(filter.offset ?? 0)

        return rows.map((row) => ({
            sessionId: row.sessionId,
            performedAt: row.performedAt,
            status: row.status as WorkoutStatus,
            sessionNotes: row.sessionNotes,
            exerciseNotes: row.exerciseNotes,
            sets: row.sets.map((set) => ({
                plannedWeightKgMin: set.plannedWeightKgMin === null ? null : Number(set.plannedWeightKgMin),
                plannedWeightKgMax: set.plannedWeightKgMax === null ? null : Number(set.plannedWeightKgMax),
                plannedRepsMin: set.plannedRepsMin === null ? null : Number(set.plannedRepsMin),
                plannedRepsMax: set.plannedRepsMax === null ? null : Number(set.plannedRepsMax),
                weightKg: Number(set.weightKg),
                reps: Number(set.reps),
                rpe: set.rpe === null ? null : Number(set.rpe),
                rir: set.rir === null ? null : Number(set.rir),
                e1rmKg: set.e1rmKg === null ? null : Number(set.e1rmKg),
                outcome: set.outcome ?? null,
                notes: set.notes ?? null,
                technique: set.technique ?? null,
            })),
        }))
    }
}
