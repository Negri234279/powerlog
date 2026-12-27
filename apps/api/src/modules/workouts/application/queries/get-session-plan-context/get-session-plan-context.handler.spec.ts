import { randomUUID } from 'node:crypto'

import { beforeEach, describe, expect, it } from 'vitest'

import { GetSessionPlanContextQuery } from '../../../../../shared/contracts/get-session-plan-context.query'
import {
    InMemoryExerciseRepository,
    InMemoryMesocycleRepository,
    InMemoryWorkoutSessionRepository,
    StubExerciseSessionHistoryReadModel,
    StubMuscleVolumeReadModel,
} from '../../../../../../tests/doubles/workouts'
import { FakeCoachLinks } from '../../../../../../tests/doubles/shared'
import { ExerciseMother, MesocycleMother, WorkoutSessionMother } from '../../../../../../tests/mothers/workouts'
import type { WorkoutSessionAggregate } from '../../../domain/entities/workout-session.entity'
import type { ExerciseSessionHistoryRow } from '../../ports/exercise-session-history.read-model'
import { RpeRangeVO } from '../../../domain/value-objects/rpe-range.vo'
import { RpeVO } from '../../../domain/value-objects/rpe.vo'
import { GetSessionPlanContextHandler } from './get-session-plan-context.handler'

const USER_ID = randomUUID()
const EXERCISE_ID = randomUUID()
const NOW = new Date('2026-01-01T00:00:00.000Z')

function plannedSession(
    overrides: { userId?: string; plannedByUserId?: string; mesocycleId?: string; mesocycleWeek?: number } = {},
): WorkoutSessionAggregate {
    const session = WorkoutSessionMother.empty({
        userId: overrides.userId ?? USER_ID,
        plannedByUserId: overrides.plannedByUserId ?? null,
        mesocycleId: overrides.mesocycleId,
        mesocycleWeek: overrides.mesocycleWeek,
        status: 'planned',
        notes: 'heavy day',
    })
    const entry = session.addEntry({ id: randomUUID(), exerciseId: EXERCISE_ID, notes: 'work up to a top set' }, NOW)
    session.addSet(entry.id, { id: randomUUID() }, NOW)

    return session
}

const historyRow = (): ExerciseSessionHistoryRow => ({
    sessionId: randomUUID(),
    performedAt: new Date('2025-12-25T00:00:00.000Z'),
    status: 'completed',
    sessionNotes: 'slept badly',
    exerciseNotes: 'belt from set 2',
    sets: [
        {
            plannedWeightKgMin: 100,
            plannedWeightKgMax: 100,
            plannedRepsMin: 5,
            plannedRepsMax: 5,
            weightKg: 102.5,
            reps: 5,
            rpe: 8,
            rir: null,
            e1rmKg: 118.5,
            outcome: 'failed',
            notes: 'felt smooth',
            technique: null,
        },
    ],
})

describe('GetSessionPlanContextHandler', () => {
    let sessions: InMemoryWorkoutSessionRepository
    let exercises: InMemoryExerciseRepository
    let history: StubExerciseSessionHistoryReadModel
    let coachLinks: FakeCoachLinks
    let mesocycles: InMemoryMesocycleRepository
    let volume: StubMuscleVolumeReadModel

    const buildHandler = () =>
        new GetSessionPlanContextHandler(sessions, exercises, history, coachLinks, mesocycles, volume)

    beforeEach(() => {
        sessions = new InMemoryWorkoutSessionRepository()
        exercises = new InMemoryExerciseRepository([ExerciseMother.create({ id: EXERCISE_ID, name: 'Back Squat' })])
        history = new StubExerciseSessionHistoryReadModel([historyRow()])
        coachLinks = new FakeCoachLinks()
        mesocycles = new InMemoryMesocycleRepository()
        volume = new StubMuscleVolumeReadModel()
    })

    it('names the lift and carries the session’s own notes', async () => {
        const session = plannedSession()
        await sessions.save(session)
        const query = new GetSessionPlanContextQuery(USER_ID, session.id, 6)

        const context = await buildHandler().execute(query)

        expect(context?.sessionNotes).toBe('heavy day')
        expect(context?.exercises[0]?.name).toBe('Back Squat')
        expect(context?.exercises[0]?.entryNotes).toBe('work up to a top set')
    })

    it('carries the notes from the history — the point of the whole context', async () => {
        const session = plannedSession()
        await sessions.save(session)
        const query = new GetSessionPlanContextQuery(USER_ID, session.id, 6)

        const context = await buildHandler().execute(query)

        const past = context?.exercises[0]?.history[0]
        expect(past?.sessionNotes).toBe('slept badly')
        expect(past?.exerciseNotes).toBe('belt from set 2')
        expect(past?.sets[0]?.notes).toBe('felt smooth')
    })

    it('says how each past set was planned and whether it was failed', async () => {
        const session = plannedSession()
        await sessions.save(session)

        const context = await buildHandler().execute(new GetSessionPlanContextQuery(USER_ID, session.id, 6))

        expect(context?.exercises[0]?.history[0]?.sets[0]).toMatchObject({
            plannedWeightKg: 100,
            plannedReps: 5,
            outcome: 'failed',
        })
    })

    it('places the session in the week of the block it came from', async () => {
        const mesocycle = MesocycleMother.withTree(EXERCISE_ID, { ownerId: USER_ID })
        await mesocycles.save(mesocycle)
        const session = plannedSession({ mesocycleId: mesocycle.id, mesocycleWeek: 2 })
        await sessions.save(session)

        const context = await buildHandler().execute(new GetSessionPlanContextQuery(USER_ID, session.id, 6))

        expect(context?.block).toEqual({
            name: 'Hypertrophy Block',
            goal: 'hypertrophy',
            notes: 'Accumulation',
            week: 2,
            totalWeeks: 2,
            weekLabel: 'Week 2',
            weekNotes: null,
        })
    })

    it('has no block when the mesocycle is gone, or there never was one', async () => {
        const orphan = plannedSession({ mesocycleId: randomUUID(), mesocycleWeek: 1 })
        const loose = plannedSession()
        await sessions.save(orphan)
        await sessions.save(loose)

        for (const session of [orphan, loose]) {
            const context = await buildHandler().execute(new GetSessionPlanContextQuery(USER_ID, session.id, 6))
            expect(context?.block).toBeNull()
        }
    })

    it('gives the owner’s recent volume, only for the muscles being trained', async () => {
        const quads = { muscle: 'quads', last7Days: 18, usualPerWeek: 10 }
        volume = new StubMuscleVolumeReadModel([quads, { muscle: 'biceps', last7Days: 6, usualPerWeek: 6 }])
        exercises = new InMemoryExerciseRepository([ExerciseMother.create({ id: EXERCISE_ID, primaryMuscle: 'quads' })])
        const session = plannedSession()
        await sessions.save(session)

        const context = await buildHandler().execute(new GetSessionPlanContextQuery(USER_ID, session.id, 6))

        expect(context?.muscleVolume).toEqual([quads])
        expect(volume.lastFilter).toEqual({ userId: USER_ID, before: session.performedAt })
    })

    it('excludes the session being programmed from its own history', async () => {
        const session = plannedSession()
        await sessions.save(session)
        const query = new GetSessionPlanContextQuery(USER_ID, session.id, 6)

        await buildHandler().execute(query)

        expect(history.lastFilter?.excludeSessionId).toBe(session.id)
        expect(history.lastFilter?.limit).toBe(6)
    })

    it('lists the sets that need programming, with their ids', async () => {
        const session = plannedSession()
        await sessions.save(session)
        const query = new GetSessionPlanContextQuery(USER_ID, session.id, 6)

        const context = await buildHandler().execute(query)

        expect(context?.exercises[0]?.sets).toEqual([
            {
                setId: session.entries[0]!.sets[0]!.id,
                order: 1,
                plannedWeightKg: null,
                plannedReps: null,
                rpe: null,
                rir: null,
                notes: null,
                technique: null,
            },
        ])
    })

    it('hands over the intensity the set was planned with, not one already logged', async () => {
        const session = plannedSession()
        session.updateSet(
            session.entries[0]!.id,
            session.entries[0]!.sets[0]!.id,
            { plannedRpe: RpeRangeVO.create(7, 8), rpe: RpeVO.create(9.5) },
            NOW,
        )
        await sessions.save(session)

        const context = await buildHandler().execute(new GetSessionPlanContextQuery(USER_ID, session.id, 6))

        expect(context?.exercises[0]?.sets[0]).toMatchObject({ rpe: 7, rir: null })
    })

    it('narrows to a single exercise entry when one is named', async () => {
        const session = plannedSession()
        const other = session.addEntry({ id: randomUUID(), exerciseId: randomUUID() }, NOW)
        session.addSet(other.id, { id: randomUUID() }, NOW)
        await sessions.save(session)
        const target = session.entries[0]!.id
        const query = new GetSessionPlanContextQuery(USER_ID, session.id, 6, target)

        const context = await buildHandler().execute(query)

        expect(context?.exercises).toHaveLength(1)
        expect(context?.exercises[0]?.entryId).toBe(target)
        // Named all the same, so it is never proposed as something new.
        expect(context?.otherExercises).toMatchObject([{ entryId: other.id, exerciseId: other.exerciseId }])
    })

    it('returns no exercises for an entry that is not in the session', async () => {
        const session = plannedSession()
        await sessions.save(session)
        const query = new GetSessionPlanContextQuery(USER_ID, session.id, 6, randomUUID())

        const context = await buildHandler().execute(query)

        // Never another entry's data — the caller turns this into "not programmable".
        expect(context?.exercises).toEqual([])
    })

    it('returns null for another user’s session', async () => {
        const session = plannedSession({ userId: randomUUID() })
        await sessions.save(session)
        const query = new GetSessionPlanContextQuery(USER_ID, session.id, 6)

        await expect(buildHandler().execute(query)).resolves.toBeNull()
    })

    it('lets the coach who planned it program an athlete’s session, off the ATHLETE’s history', async () => {
        const athleteId = randomUUID()
        const session = plannedSession({ userId: athleteId, plannedByUserId: USER_ID })
        await sessions.save(session)
        coachLinks.link(USER_ID, athleteId)
        const query = new GetSessionPlanContextQuery(USER_ID, session.id, 6)

        const context = await buildHandler().execute(query)

        expect(context?.sessionId).toBe(session.id)
        // The numbers handed to the model are the ones the ATHLETE will lift, never
        // the coach's own — that is the whole point of the context.
        expect(history.lastFilter?.userId).toBe(athleteId)
    })

    it('returns null for a coach who no longer coaches the athlete', async () => {
        const athleteId = randomUUID()
        const session = plannedSession({ userId: athleteId, plannedByUserId: USER_ID })
        await sessions.save(session)
        // No link seeded: the relationship ended after the session was planned.
        const query = new GetSessionPlanContextQuery(USER_ID, session.id, 6)

        await expect(buildHandler().execute(query)).resolves.toBeNull()
    })

    it('returns null for a linked coach on a session they did not plan', async () => {
        const athleteId = randomUUID()
        const session = plannedSession({ userId: athleteId })
        await sessions.save(session)
        coachLinks.link(USER_ID, athleteId)
        const query = new GetSessionPlanContextQuery(USER_ID, session.id, 6)

        // Coaching someone does not hand you the sessions they planned themselves.
        await expect(buildHandler().execute(query)).resolves.toBeNull()
    })

    it('returns null for a session already trained', async () => {
        const session = plannedSession()
        session.complete(NOW)
        await sessions.save(session)
        const query = new GetSessionPlanContextQuery(USER_ID, session.id, 6)

        await expect(buildHandler().execute(query)).resolves.toBeNull()
    })

    it('returns null for a session that does not exist', async () => {
        const query = new GetSessionPlanContextQuery(USER_ID, randomUUID(), 6)

        await expect(buildHandler().execute(query)).resolves.toBeNull()
    })

    it('still programs an entry whose exercise was deleted', async () => {
        exercises = new InMemoryExerciseRepository([])
        const session = plannedSession()
        await sessions.save(session)
        const query = new GetSessionPlanContextQuery(USER_ID, session.id, 6)

        const context = await buildHandler().execute(query)

        expect(context?.exercises[0]?.name).toBe('Unknown exercise')
    })
})
