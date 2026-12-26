import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { eq, sql } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import * as schema from '../database/schema'
import { EXERCISE_CATEGORIES, EXERCISE_EQUIPMENT } from '../modules/workouts/domain/exercise-taxonomy'
import { MESOCYCLE_STATUSES } from '../modules/workouts/domain/mesocycle-status'
import { DEMO_ADMIN_EMAIL, DEMO_TEAM_EMAILS, seedDemoData } from './seed-demo-data'

// A Wednesday at noon: Monday's session is done, Wednesday's and Friday's are not.
const NOW = new Date('2026-01-14T12:00:00.000Z')
const TEAM = Object.values(DEMO_TEAM_EMAILS)
const TEAM_SESSIONS = 60
const ADMIN_SESSIONS = 74
const options = { passwordHash: '$argon2id$fake', now: NOW }

let container: StartedPostgreSqlContainer
let pool: Pool
let db: NodePgDatabase<typeof schema>

beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start()
    pool = new Pool({ connectionString: container.getConnectionUri() })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: './drizzle' })
}, 120_000)

afterAll(async () => {
    await pool?.end()
    await container?.stop()
})

beforeEach(async () => {
    await db.execute(sql`TRUNCATE TABLE users, profiles, subscriptions, workout_sessions, workout_templates,
        mesocycles, coach_athlete, coach_athlete_invitations, coach_athlete_notes, notifications,
        chat_conversations CASCADE`)
})

async function adminId(): Promise<string> {
    const [admin] = await db.select().from(schema.users).where(eq(schema.users.email, DEMO_ADMIN_EMAIL))
    return admin!.id
}

describe('seedDemoData (integration)', () => {
    it('creates every account with its sessions', async () => {
        const result = await seedDemoData(db, options)

        expect(result).toEqual({ created: [DEMO_ADMIN_EMAIL, ...TEAM], sessions: TEAM_SESSIONS + ADMIN_SESSIONS })
        expect(await db.$count(schema.workoutSessions)).toBe(TEAM_SESSIONS + ADMIN_SESSIONS)
    })

    it('marks mesocycle sessions done or planned relative to now', async () => {
        await seedDemoData(db, options)

        const sessions = (await db.select().from(schema.workoutSessions)).filter((s) => s.mesocycleId)
        for (const session of sessions) {
            expect(session.status).toBe(session.performedAt < NOW ? 'completed' : 'planned')
        }
        // Left this week: two sessions for Ana, two for Luis, two for the admin.
        expect(sessions.filter((s) => s.status === 'planned')).toHaveLength(6)
    })

    it('gives the admin account admin rights and every kind of workout data', async () => {
        await seedDemoData(db, options)
        const userId = await adminId()

        const [admin] = await db.select().from(schema.users).where(eq(schema.users.id, userId))
        expect(admin).toMatchObject({ isAdmin: true, status: 'active' })
        expect(admin!.emailVerifiedAt).not.toBeNull()

        const rows = await db
            .select({ exercise: schema.exercises, set: schema.workoutSets })
            .from(schema.workoutSets)
            .innerJoin(schema.workoutExerciseEntries, eq(schema.workoutExerciseEntries.id, schema.workoutSets.entryId))
            .innerJoin(schema.exercises, eq(schema.exercises.id, schema.workoutExerciseEntries.exerciseId))
            .innerJoin(schema.workoutSessions, eq(schema.workoutSessions.id, schema.workoutExerciseEntries.sessionId))
            .where(eq(schema.workoutSessions.userId, userId))
        expect(new Set(rows.map((r) => r.exercise.category))).toEqual(new Set(EXERCISE_CATEGORIES))
        expect(new Set(rows.map((r) => r.exercise.equipment))).toEqual(new Set(EXERCISE_EQUIPMENT))
        expect(new Set(rows.map((r) => r.set.outcome))).toEqual(new Set(['success', 'failed', null]))
        expect(rows.some((r) => r.set.rpe !== null)).toBe(true)
        expect(rows.some((r) => r.set.rir !== null)).toBe(true)
        // The domain rejects a set that carries both.
        expect(rows.some((r) => r.set.rpe !== null && r.set.rir !== null)).toBe(false)
        expect(rows.some((r) => r.set.plannedRpeMin !== null && r.set.plannedRirMin !== null)).toBe(false)

        const mesocycles = await db.select().from(schema.mesocycles).where(eq(schema.mesocycles.ownerId, userId))
        expect(mesocycles.map((m) => m.status).sort()).toEqual([...MESOCYCLE_STATUSES].sort())
        expect(await db.$count(schema.workoutTemplates, eq(schema.workoutTemplates.ownerId, userId))).toBe(4)
    })

    it('changes nothing the second time', async () => {
        await seedDemoData(db, options)

        expect(await seedDemoData(db, options)).toEqual({ created: [], sessions: 0 })
        expect(await db.$count(schema.users)).toBe(5)
    })

    it('brings back a missing admin without touching the team', async () => {
        await seedDemoData(db, options)
        const userId = await adminId()
        await db.delete(schema.users).where(eq(schema.users.id, userId))
        await db.delete(schema.profiles).where(eq(schema.profiles.userId, userId))

        expect(await seedDemoData(db, options)).toEqual({ created: [DEMO_ADMIN_EMAIL], sessions: ADMIN_SESSIONS })
        expect(await db.$count(schema.users)).toBe(5)
    })

    it('runs once when launched twice at the same time', async () => {
        const results = await Promise.all([seedDemoData(db, options), seedDemoData(db, options)])

        expect(results.map((r) => r.created.length).sort()).toEqual([0, 5])
    })

    it('leaves other accounts alone', async () => {
        await db.insert(schema.users).values({ email: 'real@example.com' })

        await seedDemoData(db, options)

        const users = await db.select().from(schema.users)
        expect(users.map((u) => u.email).sort()).toEqual(['real@example.com', DEMO_ADMIN_EMAIL, ...TEAM].sort())
    })
})
