import { randomUUID } from 'node:crypto'

import { beforeEach, describe, expect, it } from 'vitest'

import { ApplySessionPlanCommand } from '../../../../../shared/contracts/apply-session-plan.command'
import type { PrescribedSet } from '../../../../../shared/contracts/session-plan-applier'
import {
    FakeClock,
    FakeIdGenerator,
    InMemoryExerciseRepository,
    InMemoryWorkoutSessionRepository,
} from '../../../../../../tests/doubles/workouts'
import { FakeCoachLinks } from '../../../../../../tests/doubles/shared'
import { ExerciseMother, WorkoutSessionMother } from '../../../../../../tests/mothers/workouts'
import type { WorkoutSessionAggregate } from '../../../domain/entities/workout-session.entity'
import {
    ExerciseEntryNotFoundError,
    ExerciseNotFoundError,
    WorkoutSessionNotFoundError,
} from '../../../domain/errors/workouts.errors'
import { RepsVO } from '../../../domain/value-objects/reps.vo'
import { WeightVO } from '../../../domain/value-objects/weight.vo'
import { ApplySessionPlanHandler } from './apply-session-plan.handler'

const USER_ID = randomUUID()
const EXERCISE_ID = randomUUID()
const ADDED_EXERCISE_ID = randomUUID()
const NOW = new Date('2026-01-01T00:00:00.000Z')

/** A planned session with one exercise and two empty sets, ready to program. */
function plannedSession(overrides: { userId?: string; plannedByUserId?: string } = {}): WorkoutSessionAggregate {
    const session = WorkoutSessionMother.empty({
        userId: overrides.userId ?? USER_ID,
        plannedByUserId: overrides.plannedByUserId ?? null,
        status: 'planned',
    })
    const entry = session.addEntry({ id: randomUUID(), exerciseId: EXERCISE_ID }, NOW)
    session.addSet(entry.id, { id: randomUUID() }, NOW)
    session.addSet(entry.id, { id: randomUUID(), notes: 'athlete wrote this' }, NOW)

    return session
}

const entryOf = (session: WorkoutSessionAggregate) => session.entries[0]!
const setsOf = (session: WorkoutSessionAggregate) => session.entries[0]!.sets

const prescribe = (entryId: string, order: number, overrides: Partial<PrescribedSet> = {}): PrescribedSet => ({
    entryId,
    order,
    plannedWeightKg: 100,
    plannedReps: 5,
    rpe: 8,
    rir: null,
    notes: null,
    technique: null,
    ...overrides,
})

describe('ApplySessionPlanHandler', () => {
    let sessions: InMemoryWorkoutSessionRepository
    let coachLinks: FakeCoachLinks
    const exercises = new InMemoryExerciseRepository([ExerciseMother.create({ id: ADDED_EXERCISE_ID })])

    const buildHandler = () =>
        new ApplySessionPlanHandler(sessions, new FakeClock(), new FakeIdGenerator(), coachLinks, exercises)

    beforeEach(() => {
        sessions = new InMemoryWorkoutSessionRepository()
        coachLinks = new FakeCoachLinks()
    })

    it('fills the existing sets positionally', async () => {
        const session = plannedSession()
        await sessions.save(session)
        const entryId = entryOf(session).id
        const command = new ApplySessionPlanCommand(USER_ID, session.id, [
            prescribe(entryId, 1),
            prescribe(entryId, 2, { plannedWeightKg: 90, rpe: null, rir: 2 }),
        ])

        await buildHandler().execute(command)

        const sets = setsOf((await sessions.findById(session.id))!)
        expect(sets).toHaveLength(2)
        expect(sets[0]!.plannedWeight?.min.value).toBe(100)
        expect(sets[1]!.plannedWeight?.min.value).toBe(90)
        // A prescription is a target: it lands in plannedRir, never in the rir
        // the athlete will report once they've actually done the set.
        expect(sets[1]!.plannedRir?.min.value).toBe(2)
        expect(sets[1]!.rir).toBeNull()
    })

    it('creates the sets the plan proposes beyond what the session has', async () => {
        const session = plannedSession()
        await sessions.save(session)
        const entryId = entryOf(session).id
        // The session has two sets; the model prescribed four.
        const command = new ApplySessionPlanCommand(USER_ID, session.id, [
            prescribe(entryId, 1),
            prescribe(entryId, 2),
            prescribe(entryId, 3, { plannedWeightKg: 90 }),
            prescribe(entryId, 4, { plannedWeightKg: 85 }),
        ])

        await buildHandler().execute(command)

        const sets = setsOf((await sessions.findById(session.id))!)
        expect(sets).toHaveLength(4)
        expect(sets.map((set) => set.order)).toEqual([1, 2, 3, 4])
        expect(sets[3]!.plannedWeight?.min.value).toBe(85)
        // A created set is planned-only: nothing performed on it.
        expect(sets[3]!.weight).toBeNull()
    })

    it('programs an entry that has no sets at all', async () => {
        const session = WorkoutSessionMother.empty({ userId: USER_ID, status: 'planned' })
        const entry = session.addEntry({ id: randomUUID(), exerciseId: EXERCISE_ID }, NOW)
        await sessions.save(session)
        const command = new ApplySessionPlanCommand(USER_ID, session.id, [
            prescribe(entry.id, 1),
            prescribe(entry.id, 2),
            prescribe(entry.id, 3),
        ])

        await buildHandler().execute(command)

        expect(setsOf((await sessions.findById(session.id))!)).toHaveLength(3)
    })

    it('leaves extra existing sets untouched when the plan proposes fewer', async () => {
        const session = plannedSession()
        await sessions.save(session)
        const entryId = entryOf(session).id
        const command = new ApplySessionPlanCommand(USER_ID, session.id, [prescribe(entryId, 1)])

        await buildHandler().execute(command)

        const sets = setsOf((await sessions.findById(session.id))!)
        // Never deletes what the athlete created.
        expect(sets).toHaveLength(2)
        expect(sets[1]!.plannedWeight).toBeNull()
    })

    it('never touches performed values', async () => {
        const session = plannedSession()
        await sessions.save(session)
        const entryId = entryOf(session).id
        const command = new ApplySessionPlanCommand(USER_ID, session.id, [prescribe(entryId, 1)])

        await buildHandler().execute(command)

        const first = setsOf((await sessions.findById(session.id))!)[0]!
        expect(first.weight).toBeNull()
        expect(first.reps).toBeNull()
    })

    it('leaves the athleteâ€™s own note alone when the plan carries none', async () => {
        const session = plannedSession()
        await sessions.save(session)
        const entryId = entryOf(session).id
        const command = new ApplySessionPlanCommand(USER_ID, session.id, [
            prescribe(entryId, 1),
            prescribe(entryId, 2, { notes: null }),
        ])

        await buildHandler().execute(command)

        expect(setsOf((await sessions.findById(session.id))!)[1]!.notes).toBe('athlete wrote this')
    })

    it('replaces the note when the plan carries one', async () => {
        const session = plannedSession()
        await sessions.save(session)
        const entryId = entryOf(session).id
        const command = new ApplySessionPlanCommand(USER_ID, session.id, [
            prescribe(entryId, 1),
            prescribe(entryId, 2, { notes: 'back-off' }),
        ])

        await buildHandler().execute(command)

        expect(setsOf((await sessions.findById(session.id))!)[1]!.notes).toBe('back-off')
    })

    it('rejects a plan naming an entry that is not in the session, changing nothing', async () => {
        const session = plannedSession()
        await sessions.save(session)
        const entryId = entryOf(session).id
        const command = new ApplySessionPlanCommand(USER_ID, session.id, [
            prescribe(entryId, 1),
            prescribe(randomUUID(), 1),
        ])

        await expect(buildHandler().execute(command)).rejects.toThrow(ExerciseEntryNotFoundError)
        expect(setsOf((await sessions.findById(session.id))!)[0]!.plannedWeight).toBeNull()
    })

    describe('with exercises the plan adds', () => {
        const added = { entryId: randomUUID(), exerciseId: ADDED_EXERCISE_ID }
        const adding = (sessionId: string, exercise = added) =>
            new ApplySessionPlanCommand(USER_ID, sessionId, [prescribe(exercise.entryId, 1)], [exercise])

        it('creates them after the session’s own, with their sets', async () => {
            const session = plannedSession()
            await sessions.save(session)

            await buildHandler().execute(adding(session.id))

            const entries = (await sessions.findById(session.id))!.entries
            expect(entries.map((entry) => entry.exerciseId)).toEqual([EXERCISE_ID, ADDED_EXERCISE_ID])
            expect(entries[1]).toMatchObject({ id: added.entryId, order: 2 })
            expect(entries[1]!.sets[0]!.plannedWeight?.min.value).toBe(100)
        })

        it('does not add them twice', async () => {
            const session = plannedSession()
            await sessions.save(session)

            await buildHandler().execute(adding(session.id))
            await buildHandler().execute(adding(session.id))

            const entries = (await sessions.findById(session.id))!.entries
            expect(entries).toHaveLength(2)
            expect(entries[1]!.sets).toHaveLength(1)
        })

        it('rejects one that is no longer in the catalog, changing nothing', async () => {
            const session = plannedSession()
            await sessions.save(session)
            const command = adding(session.id, { ...added, exerciseId: randomUUID() })

            await expect(buildHandler().execute(command)).rejects.toThrow(ExerciseNotFoundError)
            expect((await sessions.findById(session.id))!.entries).toHaveLength(1)
        })
    })

    it('refuses to program another userâ€™s session', async () => {
        const session = plannedSession({ userId: randomUUID() })
        await sessions.save(session)
        const command = new ApplySessionPlanCommand(USER_ID, session.id, [prescribe(entryOf(session).id, 1)])

        await expect(buildHandler().execute(command)).rejects.toThrow(WorkoutSessionNotFoundError)
    })

    it('lets the coach who planned it write the plan onto the athleteâ€™s session', async () => {
        const athleteId = randomUUID()
        const session = plannedSession({ userId: athleteId, plannedByUserId: USER_ID })
        await sessions.save(session)
        coachLinks.link(USER_ID, athleteId)
        const command = new ApplySessionPlanCommand(USER_ID, session.id, [prescribe(entryOf(session).id, 1)])

        await buildHandler().execute(command)

        const saved = await sessions.findById(session.id)
        expect(setsOf(saved!)[0]!.plannedWeight?.min.value).toBe(100)
        expect(setsOf(saved!)[0]!.plannedReps?.min.value).toBe(5)
    })

    it('refuses a coach who no longer coaches the athlete', async () => {
        const athleteId = randomUUID()
        const session = plannedSession({ userId: athleteId, plannedByUserId: USER_ID })
        await sessions.save(session)
        // The link is gone; a draft generated while it existed must not still land.
        const command = new ApplySessionPlanCommand(USER_ID, session.id, [prescribe(entryOf(session).id, 1)])

        await expect(buildHandler().execute(command)).rejects.toThrow(WorkoutSessionNotFoundError)
    })

    it('refuses to rewrite a session already trained', async () => {
        const session = plannedSession()
        const entryId = entryOf(session).id
        session.complete(NOW)
        await sessions.save(session)
        const command = new ApplySessionPlanCommand(USER_ID, session.id, [prescribe(entryId, 1)])

        await expect(buildHandler().execute(command)).rejects.toThrow(WorkoutSessionNotFoundError)
    })

    it('refuses a session that does not exist', async () => {
        const command = new ApplySessionPlanCommand(USER_ID, randomUUID(), [prescribe(randomUUID(), 1)])

        await expect(buildHandler().execute(command)).rejects.toThrow(WorkoutSessionNotFoundError)
    })

    const dropset = (weightKg: number): PrescribedSet['technique'] => ({
        kind: 'dropset',
        segments: [{ plannedWeightKg: weightKg, plannedReps: 8, restSeconds: null }],
    })

    it('writes the technique, and a plan without one makes it a plain set again', async () => {
        const session = plannedSession()
        await sessions.save(session)
        const entryId = entryOf(session).id
        const apply = (technique: PrescribedSet['technique']) =>
            buildHandler().execute(
                new ApplySessionPlanCommand(USER_ID, session.id, [prescribe(entryId, 1, { technique })]),
            )

        await apply(dropset(80))
        const planned = setsOf((await sessions.findById(session.id))!)[0]!.technique
        expect(planned?.kind).toBe('dropset')
        expect(planned?.segments[0]?.plannedWeight?.min.value).toBe(80)
        expect(planned?.segments[0]?.weight).toBeNull()

        await apply(null)
        expect(setsOf((await sessions.findById(session.id))!)[0]!.technique).toBeNull()
    })

    it('keeps the segments of a set already done', async () => {
        const session = plannedSession()
        const [first] = setsOf(session)
        const done = { weight: WeightVO.create(60), reps: RepsVO.create(9) }
        session.completeSet(entryOf(session).id, first!.id, 'success', {}, NOW, { kind: 'dropset', segments: [done] })
        await sessions.save(session)

        await buildHandler().execute(
            new ApplySessionPlanCommand(USER_ID, session.id, [prescribe(entryOf(session).id, 1)]),
        )

        const segments = setsOf((await sessions.findById(session.id))!)[0]!.technique?.segments
        expect(segments?.[0]?.reps?.value).toBe(9)
    })
})
