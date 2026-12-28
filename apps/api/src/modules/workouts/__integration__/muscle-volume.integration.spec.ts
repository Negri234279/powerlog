import { randomUUID } from 'node:crypto'

import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { eq, ne, sql } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import * as schema from '../../../database/schema'
import { WorkoutSessionMother } from '../../../../tests/mothers/workouts'
import { DrizzleMuscleVolumeReadModel } from '../infrastructure/persistence/read-models/drizzle-muscle-volume.read-model'
import { DrizzleWorkoutSessionRepository } from '../infrastructure/persistence/repositories/drizzle-workout-session.repository'

const TODAY = new Date('2026-03-31T10:00:00Z')
const daysAgo = (days: number) => new Date(TODAY.getTime() - days * 86_400_000)

let container: StartedPostgreSqlContainer
let pool: Pool
let db: NodePgDatabase<typeof schema>
let sessions: DrizzleWorkoutSessionRepository
let volume: DrizzleMuscleVolumeReadModel
let chest: string
let other: { id: string; muscle: string }

beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start()
    pool = new Pool({ connectionString: container.getConnectionUri() })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: './drizzle' })
    sessions = new DrizzleWorkoutSessionRepository(db)
    volume = new DrizzleMuscleVolumeReadModel(db)
    const [a] = await db.select().from(schema.exercises).where(eq(schema.exercises.primaryMuscle, 'chest')).limit(1)
    const [b] = await db.select().from(schema.exercises).where(ne(schema.exercises.primaryMuscle, 'chest')).limit(1)
    chest = a!.id
    other = { id: b!.id, muscle: b!.primaryMuscle }
}, 120_000)

afterAll(async () => {
    await pool?.end()
    await container?.stop()
})

beforeEach(async () => {
    await db.execute(sql`TRUNCATE TABLE workout_sessions RESTART IDENTITY CASCADE`)
})

describe('Muscle volume (integration)', () => {
    // withTree logs two performed sets.
    const train = (userId: string, exerciseId: string, days: number) =>
        sessions.save(WorkoutSessionMother.withTree(exerciseId, { userId, performedAt: daysAgo(days) }))

    it('sets the last week against the weeks before it, per muscle', async () => {
        const userId = randomUUID()
        for (const days of [2, 5, 10, 17, 24, 33]) await train(userId, chest, days)
        await train(userId, other.id, 12)
        // Too old, and after the session being planned.
        await train(userId, chest, 60)
        await train(userId, chest, -1)

        const rows = await volume.forUser({ userId, before: TODAY })

        expect(rows.find((row) => row.muscle === 'chest')).toEqual({ muscle: 'chest', last7Days: 4, usualPerWeek: 2 })
        expect(rows.find((row) => row.muscle === other.muscle)).toMatchObject({ last7Days: 0, usualPerWeek: 0.5 })
    })

    it('averages over the weeks there are, and has no habit for a first week', async () => {
        const [twoWeeksIn, brandNew] = [randomUUID(), randomUUID()]
        for (const days of [3, 9, 13]) await train(twoWeeksIn, chest, days)
        await train(brandNew, chest, 3)

        // Two sessions in the only earlier week: four sets a week, not one.
        expect((await volume.forUser({ userId: twoWeeksIn, before: TODAY }))[0]?.usualPerWeek).toBe(4)
        expect((await volume.forUser({ userId: brandNew, before: TODAY }))[0]?.usualPerWeek).toBeNull()
    })

    it('is empty for someone else', async () => {
        await train(randomUUID(), chest, 2)

        expect(await volume.forUser({ userId: randomUUID(), before: TODAY })).toEqual([])
    })
})
