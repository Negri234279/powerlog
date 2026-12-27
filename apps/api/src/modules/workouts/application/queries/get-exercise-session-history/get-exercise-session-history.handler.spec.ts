import { describe, expect, it } from 'vitest'

import { StubExerciseSessionHistoryReadModel } from '../../../../../../tests/doubles/workouts'
import { GetExerciseSessionHistoryHandler } from './get-exercise-session-history.handler'
import { GetExerciseSessionHistoryQuery } from './get-exercise-session-history.query'

describe('GetExerciseSessionHistoryHandler', () => {
    it('forwards the user/exercise scope and the session to exclude', async () => {
        const stub = new StubExerciseSessionHistoryReadModel([])
        const handler = new GetExerciseSessionHistoryHandler(stub)

        await handler.execute(new GetExerciseSessionHistoryQuery('u-1', 'ex-1', 'sess-1', 5, 6))

        expect(stub.lastFilter).toEqual({
            userId: 'u-1',
            exerciseId: 'ex-1',
            excludeSessionId: 'sess-1',
            limit: 5,
            offset: 6,
        })
    })

    it('defaults to the 3 newest sessions and drops the exclusion when not given', async () => {
        const stub = new StubExerciseSessionHistoryReadModel([])
        const handler = new GetExerciseSessionHistoryHandler(stub)

        await handler.execute(new GetExerciseSessionHistoryQuery('u-1', 'ex-1'))

        expect(stub.lastFilter).toEqual({
            userId: 'u-1',
            exerciseId: 'ex-1',
            excludeSessionId: undefined,
            limit: 3,
            offset: 0,
        })
    })

    it('caps the limit so a client cannot request an unbounded page', async () => {
        const stub = new StubExerciseSessionHistoryReadModel([])
        const handler = new GetExerciseSessionHistoryHandler(stub)

        await handler.execute(new GetExerciseSessionHistoryQuery('u-1', 'ex-1', null, 1000))

        expect(stub.lastFilter?.limit).toBe(20)
    })

    it('folds the planned bounds into ranges and carries the set notes', async () => {
        const performed = { weightKg: 102.5, reps: 5, rpe: 8, rir: null, e1rmKg: 119.58, outcome: null, notes: null, technique: null }
        const stub = new StubExerciseSessionHistoryReadModel([
            {
                sessionId: 'sess-1',
                performedAt: new Date('2026-01-10T00:00:00Z'),
                status: 'completed',
                sessionNotes: null,
                exerciseNotes: null,
                sets: [
                    {
                        ...performed,
                        notes: 'felt heavy',
                        plannedWeightKgMin: 100,
                        plannedWeightKgMax: 105,
                        plannedRepsMin: 5,
                        plannedRepsMax: 5,
                    },
                    {
                        ...performed,
                        plannedWeightKgMin: null,
                        plannedWeightKgMax: null,
                        plannedRepsMin: null,
                        plannedRepsMax: null,
                    },
                ],
            },
        ])
        const handler = new GetExerciseSessionHistoryHandler(stub)

        const [session] = await handler.execute(new GetExerciseSessionHistoryQuery('u-1', 'ex-1'))

        expect(session?.sets[0]).toMatchObject({
            plannedWeightKg: { min: 100, max: 105 },
            plannedReps: { min: 5, max: 5 },
            notes: 'felt heavy',
        })
        expect(session?.sets[1]).toMatchObject({ plannedWeightKg: null, plannedReps: null, notes: null })
    })
})
