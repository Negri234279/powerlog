import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { sql } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import * as schema from '../../../database/schema'
import { AiPlanDraftMother, planDraftSet } from '../../../../tests/mothers/ai'
import { DrizzleAiPlanDraftRepository } from '../infrastructure/persistence/repositories/drizzle-ai-plan-draft.repository'

const QUERY = readFileSync('src/modules/ai/__eval__/sessions/real-outcomes.sql', 'utf8')
const EARLIER = new Date('2026-03-01T00:00:00.000Z')
const LATER = new Date('2026-03-02T00:00:00.000Z')

let container: StartedPostgreSqlContainer
let pool: Pool
let db: NodePgDatabase<typeof schema>
let drafts: DrizzleAiPlanDraftRepository
let exerciseId: string

beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start()
    pool = new Pool({ connectionString: container.getConnectionUri() })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: './drizzle' })
    drafts = new DrizzleAiPlanDraftRepository(db)
    exerciseId = (await db.select().from(schema.exercises).limit(1))[0]!.id
}, 120_000)

afterAll(async () => {
    await pool?.end()
    await container?.stop()
})

beforeEach(async () => {
    await db.execute(sql`TRUNCATE TABLE ai_plan_drafts, workout_sessions RESTART IDENTITY CASCADE`)
})

type DoneSet = Partial<typeof schema.workoutSets.$inferInsert>

/** A session with one exercise, holding the sets as they ended up. */
async function trainedSession(sets: DoneSet[], status: 'planned' | 'completed' = 'completed') {
    const [session] = await db
        .insert(schema.workoutSessions)
        .values({ userId: randomUUID(), status, performedAt: LATER })
        .returning()
    const [entry] = await db
        .insert(schema.workoutExerciseEntries)
        .values({ sessionId: session!.id, exerciseId, order: 1 })
        .returning()
    if (sets.length > 0) {
        await db.insert(schema.workoutSets).values(
            sets.map((set, index) => ({
                entryId: entry!.id,
                order: index + 1,
                plannedWeightKgMin: 100,
                plannedWeightKgMax: 100,
                plannedRepsMin: 5,
                plannedRepsMax: 5,
                ...set,
            })),
        )
    }

    return { sessionId: session!.id, entryId: entry!.id }
}

/** Proposes `count` sets of 100×5 @8 and resolves the draft. */
async function propose(
    target: { sessionId: string; entryId: string },
    options: { count: number; promptVersion: number | null; status?: 'accepted' | 'discarded'; at?: Date },
) {
    const draft = AiPlanDraftMother.persistable({
        sessionId: target.sessionId,
        promptVersion: options.promptVersion,
        sets: Array.from({ length: options.count }, (_, index) =>
            planDraftSet({ entryId: target.entryId, order: index + 1 }),
        ),
    })
    if (options.status === 'discarded') draft.discard(options.at ?? EARLIER)
    else draft.accept(options.at ?? EARLIER)
    await drafts.save(draft)
}

const outcomes = async () => (await pool.query(QUERY)).rows

describe('Real outcomes of accepted plans (integration)', () => {
    it('counts what was done, failed, corrected and how hard it felt', async () => {
        const target = await trainedSession([
            { outcome: 'success', weightKg: 100, reps: 5, rpe: 9 },
            // RIR 2 is the RPE 8 that was asked for.
            { outcome: 'success', weightKg: 100, reps: 5, rir: 2 },
            { outcome: 'failed', weightKg: 100, reps: 3, plannedRepsMin: 6, plannedRepsMax: 6 },
        ])
        // The fourth set was never there: deleted, so neither done nor corrected.
        await propose(target, { count: 4, promptVersion: 2 })
        await propose(target, { count: 1, promptVersion: 2, status: 'discarded' })

        expect(await outcomes()).toEqual([
            {
                version: '2',
                modelo: 'gpt-5',
                propuestas: 2,
                aceptadas_pct: 50,
                sesiones_entrenadas: 1,
                series: 4,
                completadas_pct: 50,
                falladas_pct: 25,
                corregidas_pct: 25,
                rpe_real_menos_plan: 0.5,
                series_con_rpe: 2,
            },
        ])
    })

    it('credits a set planned twice to the last plan, and keeps versions apart', async () => {
        const target = await trainedSession([{ outcome: 'success' }])
        await propose(target, { count: 1, promptVersion: null, at: EARLIER })
        await propose(target, { count: 1, promptVersion: 2, at: LATER })

        expect(await outcomes()).toMatchObject([
            { version: '2', series: 1, completadas_pct: 100 },
            { version: 'anterior', propuestas: 1, series: 0, completadas_pct: null },
        ])
    })

    it('waits for the session to be trained', async () => {
        await propose(await trainedSession([{}], 'planned'), { count: 1, promptVersion: 2 })

        expect(await outcomes()).toMatchObject([{ aceptadas_pct: 100, sesiones_entrenadas: 0, series: 0 }])
    })
})
