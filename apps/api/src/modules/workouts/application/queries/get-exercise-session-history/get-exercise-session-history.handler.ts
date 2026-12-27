import { type IQueryHandler, QueryHandler } from '@nestjs/cqrs'

import { ExerciseSessionHistoryReadModel } from '../../ports/exercise-session-history.read-model'
import type { RangeView } from '../../range-view'
import type { SetTechniqueView } from '../../set-technique'
import type { WorkoutStatus } from '../../../domain/workout-status'
import { GetExerciseSessionHistoryQuery } from './get-exercise-session-history.query'

/** Default number of past sessions surfaced while logging (kept small for the inline panel). */
const DEFAULT_LIMIT = 3
const MAX_LIMIT = 20

export interface ExerciseHistorySetView {
    plannedWeightKg: RangeView | null
    plannedReps: RangeView | null
    weightKg: number
    reps: number
    rpe: number | null
    rir: number | null
    e1rmKg: number | null
    notes: string | null
    technique: SetTechniqueView | null
}

export interface ExerciseSessionHistoryView {
    sessionId: string
    performedAt: Date
    status: WorkoutStatus
    sets: ExerciseHistorySetView[]
}

/** The read model carries the two bounds apart; both are null when nothing was planned. */
function toRange(min: number | null, max: number | null): RangeView | null {
    return min === null || max === null ? null : { min, max }
}

@QueryHandler(GetExerciseSessionHistoryQuery)
export class GetExerciseSessionHistoryHandler implements IQueryHandler<
    GetExerciseSessionHistoryQuery,
    ExerciseSessionHistoryView[]
> {
    constructor(private readonly history: ExerciseSessionHistoryReadModel) {}

    async execute(query: GetExerciseSessionHistoryQuery): Promise<ExerciseSessionHistoryView[]> {
        const limit = Math.min(query.limit ?? DEFAULT_LIMIT, MAX_LIMIT)

        const rows = await this.history.forExercise({
            userId: query.userId,
            exerciseId: query.exerciseId,
            excludeSessionId: query.excludeSessionId ?? undefined,
            limit,
            offset: query.offset ?? 0,
        })

        return rows.map((row) => ({
            sessionId: row.sessionId,
            performedAt: row.performedAt,
            status: row.status,
            sets: row.sets.map((set) => ({
                plannedWeightKg: toRange(set.plannedWeightKgMin, set.plannedWeightKgMax),
                plannedReps: toRange(set.plannedRepsMin, set.plannedRepsMax),
                weightKg: set.weightKg,
                reps: set.reps,
                rpe: set.rpe,
                rir: set.rir,
                e1rmKg: set.e1rmKg,
                notes: set.notes,
                technique: set.technique,
            })),
        }))
    }
}
