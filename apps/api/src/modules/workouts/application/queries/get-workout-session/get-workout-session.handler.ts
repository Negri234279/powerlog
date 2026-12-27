import { type IQueryHandler, QueryHandler } from '@nestjs/cqrs'

import { CoachLinks } from '../../../../../shared/contracts/coach-links'
import type { WorkoutSessionAggregate } from '../../../domain/entities/workout-session.entity'
import { WorkoutSessionRepository } from '../../../domain/repositories/workout-session.repository'
import type { SetOutcome } from '../../../domain/set-outcome'
import type { WorkoutStatus } from '../../../domain/workout-status'
import { type RangeView, toRangeView } from '../../range-view'
import { type SetTechniqueView, toTechniqueView } from '../../set-technique'
import { requireManageableSession } from '../../require-manageable-session'
import { GetWorkoutSessionQuery } from './get-workout-session.query'

/**
 * Read models (decoupled from the aggregate). Weights are kg. The planned half is
 * ranges (what was asked for); the performed half stays single values.
 */
export interface WorkoutSetView {
    id: string
    order: number
    plannedWeightKg: RangeView | null
    plannedReps: RangeView | null
    plannedRpe: RangeView | null
    plannedRir: RangeView | null
    weightKg: number | null
    reps: number | null
    rpe: number | null
    rir: number | null
    e1rmKg: number | null
    outcome: SetOutcome | null
    notes: string | null
    technique: SetTechniqueView | null
}

export interface ExerciseEntryView {
    id: string
    exerciseId: string
    order: number
    notes: string | null
    sets: WorkoutSetView[]
}

export interface WorkoutSessionView {
    id: string
    userId: string
    status: WorkoutStatus
    performedAt: Date
    notes: string | null
    plannedByUserId: string | null
    mesocycleId: string | null
    mesocycleWeek: number | null
    createdAt: Date
    updatedAt: Date
    entries: ExerciseEntryView[]
}

export function toWorkoutSessionView(session: WorkoutSessionAggregate): WorkoutSessionView {
    return {
        id: session.id,
        userId: session.userId,
        status: session.status,
        performedAt: session.performedAt,
        notes: session.notes,
        plannedByUserId: session.plannedByUserId,
        mesocycleId: session.mesocycleId,
        mesocycleWeek: session.mesocycleWeek,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
        entries: session.entries.map((entry) => ({
            id: entry.id,
            exerciseId: entry.exerciseId,
            order: entry.order,
            notes: entry.notes,
            sets: entry.sets.map((set) => ({
                id: set.id,
                order: set.order,
                plannedWeightKg: toRangeView(set.plannedWeight),
                plannedReps: toRangeView(set.plannedReps),
                plannedRpe: toRangeView(set.plannedRpe),
                plannedRir: toRangeView(set.plannedRir),
                weightKg: set.weight?.value ?? null,
                reps: set.reps?.value ?? null,
                rpe: set.rpe?.value ?? null,
                rir: set.rir?.value ?? null,
                e1rmKg: set.e1rmKg,
                outcome: set.outcome,
                notes: set.notes,
                technique: toTechniqueView(set.technique),
            })),
        })),
    }
}

@QueryHandler(GetWorkoutSessionQuery)
export class GetWorkoutSessionHandler implements IQueryHandler<GetWorkoutSessionQuery, WorkoutSessionView> {
    constructor(
        private readonly sessions: WorkoutSessionRepository,
        private readonly coachLinks: CoachLinks,
    ) {}

    async execute(query: GetWorkoutSessionQuery): Promise<WorkoutSessionView> {
        const session = await requireManageableSession(this.sessions, this.coachLinks, query.sessionId, query.userId)
        return toWorkoutSessionView(session)
    }
}
