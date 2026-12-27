import { randomUUID } from 'node:crypto'

import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { eq, sql } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import * as schema from '../../../database/schema'
import { WorkoutSessionMother } from '../../../../tests/mothers/workouts'
import { RepsVO } from '../domain/value-objects/reps.vo'
import { WeightVO } from '../domain/value-objects/weight.vo'
import { DrizzleExerciseSessionHistoryReadModel } from '../infrastructure/persistence/read-models/drizzle-exercise-session-history.read-model'
import { DrizzleWorkoutSessionRepository } from '../infrastructure/persistence/repositories/drizzle-workout-session.repository'

let container: StartedPostgreSqlContainer
let pool: Pool
let db: NodePgDatabase<typeof schema>
let sessions: DrizzleWorkoutSessionRepository
let history: DrizzleExerciseSessionHistoryReadModel
let exA: string
let exB: string

beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start()
    pool = new Pool({ connectionString: container.getConnectionUri() })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: './drizzle' })
    sessions = new DrizzleWorkoutSessionRepository(db)
    history = new DrizzleExerciseSessionHistoryReadModel(db)
    const catalog = await db.select().from(schema.exercises).limit(2)
    exA = catalog[0]!.id
    exB = catalog[1]!.id
}, 120_000)

afterAll(async () => {
    await pool?.end()
    await container?.stop()
})

beforeEach(async () => {
    await db.execute(sql`TRUNCATE TABLE workout_sessions RESTART IDENTITY CASCADE`)
})

describe('Exercise session history (integration)', () => {
    it('returns past completed sessions of the exercise, newest first, with their performed sets', async () => {
        const userA = randomUUID()
        await sessions.save(
            WorkoutSessionMother.withTree(exA, { userId: userA, performedAt: new Date('2026-01-10T00:00:00Z') }),
        )
        await sessions.save(
            WorkoutSessionMother.withTree(exA, { userId: userA, performedAt: new Date('2026-02-20T00:00:00Z') }),
        )

        const rows = await history.forExercise({ userId: userA, exerciseId: exA, limit: 3 })

        expect(rows.map((r) => r.performedAt.toISOString())).toEqual([
            '2026-02-20T00:00:00.000Z',
            '2026-01-10T00:00:00.000Z',
        ])
        // withTree logs 102.5×5 @8 (top, planned 100×5) then 90×8 RIR2 (backoff, no plan).
        expect(rows[0]!.sets).toEqual([
            {
                plannedWeightKgMin: 100,
                plannedWeightKgMax: 100,
                plannedRepsMin: 5,
                plannedRepsMax: 5,
                weightKg: 102.5,
                reps: 5,
                rpe: 8,
                rir: null,
                e1rmKg: expect.closeTo(119.58, 2),
                outcome: null,
                notes: null,
                technique: null,
            },
            {
                plannedWeightKgMin: null,
                plannedWeightKgMax: null,
                plannedRepsMin: null,
                plannedRepsMax: null,
                weightKg: 90,
                reps: 8,
                rpe: null,
                rir: 2,
                e1rmKg: expect.closeTo(114, 2),
                outcome: null,
                notes: 'backoff',
                technique: null,
            },
        ])
    })

    it('reads a blank weight as no added load on a bodyweight lift, and as nothing done elsewhere', async () => {
        const userA = randomUUID()
        const byEquipment = async (equipment: 'bodyweight' | 'barbell') =>
            (await db.select().from(schema.exercises).where(eq(schema.exercises.equipment, equipment)).limit(1))[0]!.id
        const marks = []
        for (const equipment of ['bodyweight', 'barbell'] as const) {
            const exerciseId = await byEquipment(equipment)
            const session = WorkoutSessionMother.withTree(exerciseId, { userId: userA })
            const entry = session.entries[0]!
            for (const set of entry.sets) session.updateSet(entry.id, set.id, { weight: null }, new Date())
            await sessions.save(session)
            const [row] = await history.forExercise({ userId: userA, exerciseId, limit: 3 })
            marks.push(row?.sets.map(({ weightKg, reps }) => [weightKg, reps]))
        }

        expect(marks).toEqual([
            [
                [0, 5],
                [0, 8],
            ],
            undefined,
        ])
    })

    it('says which sets were marked as failed', async () => {
        const userA = randomUUID()
        const session = WorkoutSessionMother.withTree(exA, { userId: userA })
        const entry = session.entries[0]!
        session.updateSet(entry.id, entry.sets[0]!.id, { outcome: 'failed' }, new Date())
        await sessions.save(session)

        const [row] = await history.forExercise({ userId: userA, exerciseId: exA, limit: 3 })

        expect(row?.sets.map((set) => set.outcome)).toEqual(['failed', null])
    })

    it('carries the notes the athlete wrote, at every level', async () => {
        const userA = randomUUID()
        await sessions.save(
            WorkoutSessionMother.withTree(exA, {
                userId: userA,
                performedAt: new Date('2026-01-10T00:00:00Z'),
                notes: 'slept badly',
            }),
        )

        const [row] = await history.forExercise({ userId: userA, exerciseId: exA, limit: 3 })

        // These three feed the AI's prescription; without them it programs blind.
        expect(row?.sessionNotes).toBe('slept badly')
        expect(row?.exerciseNotes).toBe('top set then backoff')
        expect(row?.sets[1]?.notes).toBe('backoff')
    })

    it('leaves the notes null when the athlete wrote none', async () => {
        const userA = randomUUID()
        const session = WorkoutSessionMother.empty({ userId: userA, performedAt: new Date('2026-01-10T00:00:00Z') })
        const entry = session.addEntry({ id: randomUUID(), exerciseId: exA }, new Date())
        session.addSet(entry.id, { id: randomUUID(), weight: WeightVO.create(100), reps: RepsVO.create(5) }, new Date())
        session.complete(new Date())
        await sessions.save(session)

        const [row] = await history.forExercise({ userId: userA, exerciseId: exA, limit: 3 })

        // `string_agg` over a single NULL entry note must not yield an empty string.
        expect(row?.sessionNotes).toBeNull()
        expect(row?.exerciseNotes).toBeNull()
        expect(row?.sets[0]?.notes).toBeNull()
    })

    it('excludes the given session and other exercises, and is user-scoped', async () => {
        const userA = randomUUID()
        const userB = randomUUID()
        const current = WorkoutSessionMother.withTree(exA, {
            userId: userA,
            performedAt: new Date('2026-03-01T00:00:00Z'),
        })
        await sessions.save(current)
        await sessions.save(
            WorkoutSessionMother.withTree(exB, { userId: userA, performedAt: new Date('2026-02-01T00:00:00Z') }),
        )
        await sessions.save(
            WorkoutSessionMother.withTree(exA, { userId: userB, performedAt: new Date('2026-02-01T00:00:00Z') }),
        )

        const rows = await history.forExercise({
            userId: userA,
            exerciseId: exA,
            excludeSessionId: current.id,
            limit: 3,
        })

        expect(rows).toEqual([])
    })

    it('ignores planned (not completed) sessions and honours the limit', async () => {
        const userA = randomUUID()
        for (const day of ['2026-01-05', '2026-01-12', '2026-01-19']) {
            await sessions.save(
                WorkoutSessionMother.withTree(exA, { userId: userA, performedAt: new Date(`${day}T00:00:00Z`) }),
            )
        }
        // A planned session (never `complete()`d) must not appear even though it
        // logs exA with a real performed set.
        const now = new Date('2026-01-26T00:00:00Z')
        const planned = WorkoutSessionMother.empty({ userId: userA, performedAt: now })
        const entry = planned.addEntry({ id: randomUUID(), exerciseId: exA, notes: null }, now)
        planned.addSet(entry.id, { id: randomUUID(), weight: WeightVO.create(80), reps: RepsVO.create(5) }, now)
        await sessions.save(planned)

        const rows = await history.forExercise({ userId: userA, exerciseId: exA, limit: 2 })

        expect(rows).toHaveLength(2)
        expect(rows.map((r) => r.performedAt.toISOString())).toEqual([
            '2026-01-19T00:00:00.000Z',
            '2026-01-12T00:00:00.000Z',
        ])
    })

    it('pages through every session with the offset, without repeats, until none are left', async () => {
        const userA = randomUUID()
        // Two on the same instant: the order between them must hold across pages.
        const days = ['2026-01-05', '2026-01-12', '2026-01-12', '2026-01-19', '2026-01-26']
        for (const day of days) {
            await sessions.save(
                WorkoutSessionMother.withTree(exA, { userId: userA, performedAt: new Date(`${day}T00:00:00Z`) }),
            )
        }

        const page = (offset: number) => history.forExercise({ userId: userA, exerciseId: exA, limit: 2, offset })
        const pages = [await page(0), await page(2), await page(4), await page(6)]

        expect(pages.map((p) => p.length)).toEqual([2, 2, 1, 0])
        expect(new Set(pages.flat().map((r) => r.sessionId)).size).toBe(5)
        expect(pages.flat().map((r) => r.performedAt.toISOString().slice(0, 10))).toEqual([...days].reverse())
    })
})
