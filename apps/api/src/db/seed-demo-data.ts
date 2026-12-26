import { randomUUID } from 'node:crypto'

import { inArray, sql } from 'drizzle-orm'

import type { Database } from '../database/database.module'
import * as schema from '../database/schema'
import { seedAdminTraining } from './demo-admin-training'
import {
    DAY_MS,
    type DayPlan,
    insertMesocycle,
    insertSessions,
    insertTemplate,
    loadExercises,
    mesocycleProgress,
    type OneRepMaxes,
    programSession,
    required,
    type SessionSpec,
    startOfWeek,
    trainingTime,
    type Transaction,
} from './demo-training'

/** The account to use when you just need to get in: admin rights and full data. */
export const DEMO_ADMIN_EMAIL = 'admin@powerlog.local'

/** A coach and their athletes. They reference each other, so they go together. */
export const DEMO_TEAM_EMAILS = {
    coach: 'coach@powerlog.local',
    ana: 'ana@powerlog.local',
    luis: 'luis@powerlog.local',
    marta: 'marta@powerlog.local',
} as const

const SEED_LOCK_KEY = 4_011_990
const ACCOUNT_AGE_DAYS = 18 * 7

/** The team's block started two weeks ago: weeks 1–2 are done, week 3 is running. */
const CURRENT_WEEK = 3

const TEAM_PROGRAM: DayPlan[] = [
    {
        label: 'Sentadilla',
        dayOffset: 0,
        exercises: [
            { slug: 'back-squat', load: { lift: 'squat', pct: 0.75 }, sets: 4, reps: 5 },
            { slug: 'romanian-deadlift', load: { lift: 'deadlift', pct: 0.55 }, sets: 3, reps: 8 },
            { slug: 'leg-press', load: { lift: 'squat', pct: 1.1 }, sets: 3, reps: 10 },
        ],
    },
    {
        label: 'Press banca',
        dayOffset: 2,
        exercises: [
            { slug: 'bench-press', load: { lift: 'bench', pct: 0.77 }, sets: 4, reps: 5 },
            { slug: 'overhead-press', load: { lift: 'press', pct: 0.7 }, sets: 3, reps: 8 },
            { slug: 'barbell-row', load: { lift: 'row', pct: 0.7 }, sets: 4, reps: 8 },
        ],
    },
    {
        label: 'Peso muerto',
        dayOffset: 4,
        exercises: [
            { slug: 'conventional-deadlift', load: { lift: 'deadlift', pct: 0.78 }, sets: 3, reps: 4 },
            { slug: 'pause-bench-press', load: { lift: 'bench', pct: 0.68 }, sets: 3, reps: 6 },
            { slug: 'lat-pulldown', load: { lift: 'row', pct: 0.6 }, sets: 3, reps: 10 },
        ],
    },
]

interface SeedOptions {
    passwordHash: string
    now: Date
}

export interface SeedResult {
    /** Emails of the accounts created by this run; empty when they all existed. */
    created: string[]
    sessions: number
}

/**
 * Fills a development database with demo accounts and training data.
 *
 * The admin and the team are created independently, each only if missing: an
 * existing one is never touched, so it is safe to re-run and never overwrites
 * what someone edited. All or nothing per run. Dates are relative to `now`, so
 * the running mesocycles look current on the day it runs.
 */
export async function seedDemoData(db: Database, options: SeedOptions): Promise<SeedResult> {
    return db.transaction(async (tx) => {
        // Two concurrent runs queue here; the second one then sees the accounts.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(${SEED_LOCK_KEY})`)

        const teamEmails = Object.values(DEMO_TEAM_EMAILS)
        const rows = await tx
            .select({ email: schema.users.email })
            .from(schema.users)
            .where(inArray(schema.users.email, [DEMO_ADMIN_EMAIL, ...teamEmails]))
        const existing = new Set(rows.map((row) => row.email))

        const result: SeedResult = { created: [], sessions: 0 }
        if (!existing.has(DEMO_ADMIN_EMAIL)) {
            result.sessions += await seedAdmin(tx, options)
            result.created.push(DEMO_ADMIN_EMAIL)
        }
        if (!teamEmails.some((email) => existing.has(email))) {
            result.sessions += await seedTeam(tx, options)
            result.created.push(...teamEmails)
        }
        return result
    })
}

async function seedAdmin(tx: Transaction, options: SeedOptions): Promise<number> {
    const userId = await insertAccount(
        tx,
        options,
        { email: DEMO_ADMIN_EMAIL, isAdmin: true },
        {
            displayName: 'demo_admin',
            firstName: 'Admin',
            lastName: 'Demo',
            sex: 'male',
            birthDate: '1993-02-18',
            heightCm: 178,
        },
    )
    await grantPlan(tx, userId, 'athlete-elite', options.now)
    return seedAdminTraining(tx, userId, options.now)
}

async function seedTeam(tx: Transaction, options: SeedOptions): Promise<number> {
    const { now } = options
    const exerciseId = await loadExercises(
        tx,
        TEAM_PROGRAM.flatMap((day) => day.exercises.map((exercise) => exercise.slug)),
    )
    const thisMonday = startOfWeek(now)
    const daysFromMonday = (days: number): Date => new Date(thisMonday.getTime() + days * DAY_MS)

    // ── Accounts: Luis and Marta stay on the free plan ───────────
    const coachId = await insertAccount(
        tx,
        options,
        { email: DEMO_TEAM_EMAILS.coach, role: 'coach' },
        {
            displayName: 'demo_coach',
            firstName: 'Carlos',
            lastName: 'Entrenador',
            bio: 'Entrenador de powerlifting.',
        },
    )
    const anaId = await insertAccount(
        tx,
        options,
        { email: DEMO_TEAM_EMAILS.ana },
        {
            displayName: 'demo_ana',
            firstName: 'Ana',
            lastName: 'García',
            sex: 'female',
            birthDate: '1996-04-12',
            heightCm: 166,
        },
    )
    const luisId = await insertAccount(
        tx,
        options,
        { email: DEMO_TEAM_EMAILS.luis },
        {
            displayName: 'demo_luis',
            firstName: 'Luis',
            lastName: 'Pérez',
            sex: 'male',
            birthDate: '1991-09-30',
            heightCm: 180,
        },
    )
    const martaId = await insertAccount(
        tx,
        options,
        { email: DEMO_TEAM_EMAILS.marta },
        { displayName: 'demo_marta', firstName: 'Marta', lastName: 'Ruiz' },
    )
    await grantPlan(tx, coachId, 'coach-pro', now)
    await grantPlan(tx, anaId, 'athlete-pro', now)

    // ── Training ─────────────────────────────────────────────────
    const anaMaxes: OneRepMaxes = { squat: 110, bench: 62.5, deadlift: 135, press: 42.5, row: 65 }
    const luisMaxes: OneRepMaxes = { squat: 160, bench: 115, deadlift: 200, press: 75, row: 105 }
    const athletes = [
        { userId: anaId, name: 'Bloque de fuerza · Ana', maxes: anaMaxes, historyWeeks: 10 },
        // Few weeks on purpose: the free plan caps the number of workouts.
        { userId: luisId, name: 'Bloque de fuerza · Luis', maxes: luisMaxes, historyWeeks: 4 },
    ]
    const sessions: SessionSpec[] = []

    for (const { userId, name, maxes, historyWeeks } of athletes) {
        // Free training before the block, slowly getting stronger.
        for (let week = 0; week < historyWeeks; week++) {
            const weeksAgo = CURRENT_WEEK - 1 + historyWeeks - week
            for (const day of TEAM_PROGRAM) {
                sessions.push(
                    programSession({
                        userId,
                        day,
                        performedAt: trainingTime(daysFromMonday(day.dayOffset - weeksAgo * 7)),
                        now,
                        maxes,
                        progress: 0.9 + (0.1 * week) / historyWeeks,
                    }),
                )
            }
        }

        const mesocycleId = await insertMesocycle(tx, exerciseId, {
            ownerId: userId,
            plannedByUserId: coachId,
            name,
            goal: 'Subir el total de básicos',
            status: 'active',
            startDate: daysFromMonday(-(CURRENT_WEEK - 1) * 7),
            program: TEAM_PROGRAM,
            maxes,
        })
        // The last week is left ungenerated, so that flow can be tried too.
        for (let week = 1; week <= CURRENT_WEEK; week++) {
            for (const day of TEAM_PROGRAM) {
                sessions.push(
                    programSession({
                        userId,
                        day,
                        performedAt: trainingTime(daysFromMonday(day.dayOffset + (week - CURRENT_WEEK) * 7)),
                        now,
                        maxes,
                        progress: mesocycleProgress(week),
                        plannedByUserId: coachId,
                        mesocycle: { id: mesocycleId, week },
                    }),
                )
            }
        }
    }
    const sessionCount = await insertSessions(tx, exerciseId, sessions)

    await insertTemplate(tx, exerciseId, {
        ownerId: anaId,
        scope: 'personal',
        day: TEAM_PROGRAM[0]!,
        maxes: anaMaxes,
    })
    await insertTemplate(tx, exerciseId, {
        ownerId: coachId,
        scope: 'coaching',
        day: TEAM_PROGRAM[1]!,
        maxes: luisMaxes,
    })

    // ── Coaching: Ana and Luis linked, Marta still to answer ─────
    const linkedAt = daysFromMonday(-20)
    const invitationId = randomUUID()
    const accepted = { coachId, status: 'accepted' as const, createdAt: linkedAt }
    await tx.insert(schema.coachAthleteInvitations).values([
        { ...accepted, athleteId: anaId, email: DEMO_TEAM_EMAILS.ana },
        { ...accepted, athleteId: luisId, email: DEMO_TEAM_EMAILS.luis },
        { id: invitationId, coachId, athleteId: martaId, email: DEMO_TEAM_EMAILS.marta, status: 'pending' },
    ])
    await tx.insert(schema.coachAthlete).values([
        { coachId, athleteId: anaId, createdAt: linkedAt },
        { coachId, athleteId: luisId, createdAt: linkedAt },
    ])
    await tx.insert(schema.coachAthleteNotes).values({
        coachId,
        athleteId: anaId,
        body: 'Vigilar la profundidad en sentadilla. Objetivo: competir en primavera.',
    })
    await tx.insert(schema.notifications).values({
        userId: martaId,
        type: 'coach_invitation',
        data: { invitationId, coachId, coachUsername: 'demo_coach' },
    })

    // ── Chat ─────────────────────────────────────────────────────
    const anaChat = randomUUID()
    await tx.insert(schema.chatConversations).values([
        { id: anaChat, coachId, athleteId: anaId, createdAt: linkedAt },
        { coachId, athleteId: luisId, createdAt: linkedAt },
    ])
    const hoursAgo = (hours: number): Date => new Date(now.getTime() - hours * 60 * 60 * 1000)
    const messages = [
        { senderId: coachId, body: '¡Hola Ana! ¿Qué tal la semana?', createdAt: hoursAgo(26) },
        { senderId: anaId, body: 'Muy bien, la sentadilla se movió rápida.', createdAt: hoursAgo(25) },
        { senderId: coachId, body: 'Genial, entonces seguimos con el plan.', createdAt: hoursAgo(2) },
    ].map((message) => ({ ...message, id: randomUUID(), conversationId: anaChat }))
    await tx.insert(schema.chatMessages).values(messages)
    // Ana has not opened the last message: her inbox shows one unread.
    const readUpTo = (userId: string, index: number) => ({
        conversationId: anaChat,
        userId,
        lastDeliveredMessageId: messages[index]!.id,
        lastReadMessageId: messages[index]!.id,
        lastReadAt: messages[index]!.createdAt,
    })
    await tx.insert(schema.chatParticipantState).values([readUpTo(coachId, 2), readUpTo(anaId, 1)])

    return sessionCount
}

async function insertAccount(
    tx: Transaction,
    { passwordHash, now }: SeedOptions,
    user: Pick<typeof schema.users.$inferInsert, 'email' | 'role' | 'isAdmin'>,
    profile: Omit<typeof schema.profiles.$inferInsert, 'userId'>,
): Promise<string> {
    const userId = randomUUID()
    const createdAt = new Date(startOfWeek(now).getTime() - ACCOUNT_AGE_DAYS * DAY_MS)

    await tx
        .insert(schema.users)
        .values({ ...user, id: userId, hashedPassword: passwordHash, emailVerifiedAt: createdAt, createdAt })
    await tx
        .insert(schema.profiles)
        .values({ country: 'ES', timezone: 'Europe/Madrid', locale: 'es', ...profile, userId, createdAt })
    return userId
}

/** A manual grant for a year, like the comp an admin gives. */
async function grantPlan(tx: Transaction, userId: string, slug: string, now: Date): Promise<void> {
    const plans = await tx.select().from(schema.plans)
    const plan = required(
        plans.find((p) => p.slug === slug),
        `plan "${slug}"`,
    )
    await tx.insert(schema.subscriptions).values({
        userId,
        planId: plan.id,
        audience: plan.audience,
        gateway: 'manual',
        status: 'active',
        currentPeriodStart: now,
        currentPeriodEnd: new Date(now.getTime() + 365 * DAY_MS),
    })
}
