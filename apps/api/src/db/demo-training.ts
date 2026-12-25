import { randomUUID } from 'node:crypto'

import { inArray } from 'drizzle-orm'

import type { Database } from '../database/database.module'
import * as schema from '../database/schema'
import { epleyOneRepMax } from '../modules/workouts/domain/e1rm'
import type { MesocycleStatus } from '../modules/workouts/domain/mesocycle-status'
import type { SetOutcome } from '../modules/workouts/domain/set-outcome'
import type { WorkoutStatus } from '../modules/workouts/domain/workout-status'

export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

export const DAY_MS = 24 * 60 * 60 * 1000
export const MESOCYCLE_WEEKS = 4

type Lift = 'squat' | 'bench' | 'deadlift' | 'press' | 'row'
export type OneRepMaxes = Record<Lift, number>

interface ExercisePlan {
    slug: string
    /** Which 1RM the load derives from, and how much of it. Absent → bodyweight. */
    load?: { lift: Lift; pct: number }
    sets: number
    reps: number
    /** Makes the rep target a range (`8-12`). */
    repsMax?: number
    /** How intensity is prescribed and logged; a set carries one or the other. */
    intensity?: 'rpe' | 'rir'
}

export interface DayPlan {
    label: string
    /** 0 = Monday. */
    dayOffset: number
    exercises: ExercisePlan[]
}

/** A set as the seeder describes it; ranges are `[min, max]`. */
export interface SetSpec {
    planned?: { weight?: [number, number]; reps?: [number, number]; rpe?: [number, number]; rir?: [number, number] }
    /** Absent → the set is still pending. */
    done?: { weight?: number; reps?: number; rpe?: number; rir?: number; outcome: SetOutcome }
    notes?: string
}

export interface SessionSpec {
    userId: string
    status: WorkoutStatus
    performedAt: Date
    notes?: string
    plannedByUserId?: string
    mesocycle?: { id: string; week: number }
    exercises: { slug: string; notes?: string; sets: SetSpec[] }[]
}

/** Slug → id lookup over the catalog the migrations seed. */
export type ExerciseLookup = (slug: string) => string

export async function loadExercises(tx: Transaction, slugs: string[]): Promise<ExerciseLookup> {
    const rows = await tx
        .select({ id: schema.exercises.id, slug: schema.exercises.slug })
        .from(schema.exercises)
        .where(inArray(schema.exercises.slug, slugs))
    const ids = new Map(rows.map((row) => [row.slug, row.id]))
    return (slug) => required(ids.get(slug), `exercise "${slug}"`)
}

export async function insertSessions(
    tx: Transaction,
    exerciseId: ExerciseLookup,
    specs: SessionSpec[],
): Promise<number> {
    const sessions: (typeof schema.workoutSessions.$inferInsert)[] = []
    const entries: (typeof schema.workoutExerciseEntries.$inferInsert)[] = []
    const sets: (typeof schema.workoutSets.$inferInsert)[] = []

    for (const spec of specs) {
        const sessionId = randomUUID()
        sessions.push({
            id: sessionId,
            userId: spec.userId,
            status: spec.status,
            performedAt: spec.performedAt,
            notes: spec.notes,
            plannedByUserId: spec.plannedByUserId,
            mesocycleId: spec.mesocycle?.id,
            mesocycleWeek: spec.mesocycle?.week,
        })
        spec.exercises.forEach((exercise, exerciseIndex) => {
            const entryId = randomUUID()
            entries.push({
                id: entryId,
                sessionId,
                exerciseId: exerciseId(exercise.slug),
                order: exerciseIndex + 1,
                notes: exercise.notes,
            })
            exercise.sets.forEach(({ planned, done, notes }, setIndex) => {
                sets.push({
                    entryId,
                    order: setIndex + 1,
                    plannedWeightKgMin: planned?.weight?.[0],
                    plannedWeightKgMax: planned?.weight?.[1],
                    plannedRepsMin: planned?.reps?.[0],
                    plannedRepsMax: planned?.reps?.[1],
                    plannedRpeMin: planned?.rpe?.[0],
                    plannedRpeMax: planned?.rpe?.[1],
                    plannedRirMin: planned?.rir?.[0],
                    plannedRirMax: planned?.rir?.[1],
                    weightKg: done?.weight,
                    reps: done?.reps,
                    rpe: done?.rpe,
                    rir: done?.rir,
                    e1rmKg:
                        done?.weight !== undefined && done.reps !== undefined
                            ? epleyOneRepMax(done.weight, done.reps)
                            : undefined,
                    outcome: done?.outcome,
                    notes,
                })
            })
        })
    }

    await tx.insert(schema.workoutSessions).values(sessions)
    await tx.insert(schema.workoutExerciseEntries).values(entries)
    await tx.insert(schema.workoutSets).values(sets)
    return sessions.length
}

/**
 * One day of a program as a session: logged if its time has passed, else planned.
 * With `failLastTopSet` the last set of the main lift misses its final reps.
 */
export function programSession(input: {
    userId: string
    day: DayPlan
    performedAt: Date
    now: Date
    maxes: OneRepMaxes
    progress: number
    plannedByUserId?: string
    mesocycle?: { id: string; week: number }
    failLastTopSet?: boolean
}): SessionSpec {
    const completed = input.performedAt < input.now
    return {
        userId: input.userId,
        status: completed ? 'completed' : 'planned',
        performedAt: input.performedAt,
        notes: input.day.label,
        plannedByUserId: input.plannedByUserId,
        mesocycle: input.mesocycle,
        exercises: input.day.exercises.map((exercise, exerciseIndex) => ({
            slug: exercise.slug,
            sets: plannedSets(exercise, input.maxes, input.progress).map((planned, setIndex) => {
                if (!completed) return { planned }
                const failed = input.failLastTopSet === true && exerciseIndex === 0 && setIndex === exercise.sets - 1
                return {
                    planned,
                    done: {
                        weight: planned.weight?.[0],
                        reps: failed ? Math.max(1, exercise.reps - 2) : exercise.reps,
                        // Fatigue: every set feels a bit harder than the previous one.
                        ...(exercise.intensity === 'rir'
                            ? { rir: failed ? 0 : Math.max(0, 3 - setIndex) }
                            : { rpe: failed ? 10 : Math.min(9.5, 7 + setIndex * 0.5) }),
                        outcome: failed ? 'failed' : 'success',
                    },
                    notes: failed ? 'Se quedó a media subida.' : undefined,
                }
            }),
        })),
    }
}

/** Inserts a whole programmed block (weeks → days → exercises → sets). */
export async function insertMesocycle(
    tx: Transaction,
    exerciseId: ExerciseLookup,
    input: {
        ownerId: string
        plannedByUserId?: string
        name: string
        goal: string
        status: MesocycleStatus
        startDate?: Date
        program: DayPlan[]
        maxes: OneRepMaxes
    },
): Promise<string> {
    const mesocycleId = randomUUID()
    const weeks: (typeof schema.mesocycleMicrocycles.$inferInsert)[] = []
    const days: (typeof schema.mesocycleDays.$inferInsert)[] = []
    const exercises: (typeof schema.mesocycleDayExercises.$inferInsert)[] = []
    const sets: (typeof schema.mesocycleDaySets.$inferInsert)[] = []

    for (let week = 1; week <= MESOCYCLE_WEEKS; week++) {
        const microcycleId = randomUUID()
        weeks.push({ id: microcycleId, mesocycleId, weekIndex: week, label: `Semana ${week}` })

        input.program.forEach((day, dayIndex) => {
            const dayId = randomUUID()
            days.push({ id: dayId, microcycleId, order: dayIndex + 1, dayOffset: day.dayOffset, label: day.label })

            day.exercises.forEach((exercise, exerciseIndex) => {
                const dayExerciseId = randomUUID()
                exercises.push({
                    id: dayExerciseId,
                    dayId,
                    exerciseId: exerciseId(exercise.slug),
                    order: exerciseIndex + 1,
                })
                sets.push(
                    ...programmedSetRows(exercise, input.maxes, mesocycleProgress(week)).map((set) => ({
                        ...set,
                        dayExerciseId,
                    })),
                )
            })
        })
    }

    await tx.insert(schema.mesocycles).values({
        id: mesocycleId,
        ownerId: input.ownerId,
        plannedByUserId: input.plannedByUserId,
        name: input.name,
        goal: input.goal,
        startDate: input.startDate,
        status: input.status,
        createdAt: input.startDate,
    })
    await tx.insert(schema.mesocycleMicrocycles).values(weeks)
    await tx.insert(schema.mesocycleDays).values(days)
    await tx.insert(schema.mesocycleDayExercises).values(exercises)
    await tx.insert(schema.mesocycleDaySets).values(sets)

    return mesocycleId
}

export async function insertTemplate(
    tx: Transaction,
    exerciseId: ExerciseLookup,
    input: { ownerId: string; scope: 'personal' | 'coaching'; day: DayPlan; maxes: OneRepMaxes; notes?: string },
): Promise<void> {
    const templateId = randomUUID()
    const rows = input.day.exercises.map((exercise, i) => ({ id: randomUUID(), exercise, order: i + 1 }))

    await tx.insert(schema.workoutTemplates).values({
        id: templateId,
        ownerId: input.ownerId,
        scope: input.scope,
        name: input.day.label,
        notes: input.notes,
    })
    await tx
        .insert(schema.workoutTemplateExercises)
        .values(
            rows.map(({ id, exercise, order }) => ({ id, templateId, exerciseId: exerciseId(exercise.slug), order })),
        )
    await tx
        .insert(schema.workoutTemplateSets)
        .values(
            rows.flatMap(({ id, exercise }) =>
                programmedSetRows(exercise, input.maxes, 1).map((set) => ({ ...set, templateExerciseId: id })),
            ),
        )
}

/** Load goes up 2.5% every week of the block. */
export function mesocycleProgress(week: number): number {
    return 1 + (week - 1) * 0.025
}

function plannedSets(exercise: ExercisePlan, maxes: OneRepMaxes, progress: number): NonNullable<SetSpec['planned']>[] {
    // Rounded to the 2.5 kg a real bar allows.
    const weight = exercise.load && Math.round((maxes[exercise.load.lift] * exercise.load.pct * progress) / 2.5) * 2.5
    return Array.from({ length: exercise.sets }, () => ({
        ...(weight !== undefined && { weight: [weight, weight] as [number, number] }),
        reps: [exercise.reps, exercise.repsMax ?? exercise.reps],
        ...(exercise.intensity === 'rir' ? { rir: [1, 3] } : { rpe: [7, 8.5] }),
    }))
}

/** Template and mesocycle sets: same targets, but their RPE/RIR columns have no prefix. */
function programmedSetRows(exercise: ExercisePlan, maxes: OneRepMaxes, progress: number) {
    return plannedSets(exercise, maxes, progress).map(({ weight, reps, rpe, rir }, i) => ({
        order: i + 1,
        plannedWeightKgMin: weight?.[0],
        plannedWeightKgMax: weight?.[1],
        plannedRepsMin: reps?.[0],
        plannedRepsMax: reps?.[1],
        rpeMin: rpe?.[0],
        rpeMax: rpe?.[1],
        rirMin: rir?.[0],
        rirMax: rir?.[1],
    }))
}

/** Monday 00:00 UTC of the week `date` falls in. */
export function startOfWeek(date: Date): Date {
    const midnight = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
    return new Date(midnight - ((date.getUTCDay() + 6) % 7) * DAY_MS)
}

/** Sessions happen at 17:00 UTC. */
export function trainingTime(day: Date): Date {
    return new Date(day.getTime() + 17 * 60 * 60 * 1000)
}

export function required<T>(value: T | undefined, what: string): T {
    if (value === undefined) throw new Error(`Demo seed: ${what} not found — are the migrations applied?`)
    return value
}
