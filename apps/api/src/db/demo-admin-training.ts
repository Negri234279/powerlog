import {
    DAY_MS,
    type DayPlan,
    insertMesocycle,
    insertSessions,
    insertTemplate,
    loadExercises,
    MESOCYCLE_WEEKS,
    mesocycleProgress,
    type OneRepMaxes,
    programSession,
    type SessionSpec,
    startOfWeek,
    trainingTime,
    type Transaction,
} from './demo-training'

const MAXES: OneRepMaxes = { squat: 150, bench: 105, deadlift: 185, press: 67.5, row: 95 }

/** Covers every exercise category and equipment, RPE and RIR, fixed reps and ranges. */
const PROGRAM: DayPlan[] = [
    {
        label: 'Pierna',
        dayOffset: 0,
        exercises: [
            { slug: 'back-squat', load: { lift: 'squat', pct: 0.75 }, sets: 4, reps: 5 },
            { slug: 'leg-press', load: { lift: 'squat', pct: 1.1 }, sets: 3, reps: 10, repsMax: 12, intensity: 'rir' },
            { slug: 'lying-leg-curl', load: { lift: 'squat', pct: 0.3 }, sets: 3, reps: 12, intensity: 'rir' },
            { slug: 'hanging-leg-raise', sets: 3, reps: 12, repsMax: 15, intensity: 'rir' },
        ],
    },
    {
        label: 'Empuje',
        dayOffset: 1,
        exercises: [
            { slug: 'bench-press', load: { lift: 'bench', pct: 0.77 }, sets: 4, reps: 5 },
            {
                slug: 'incline-dumbbell-press',
                load: { lift: 'bench', pct: 0.28 },
                sets: 3,
                reps: 8,
                repsMax: 12,
                intensity: 'rir',
            },
            { slug: 'cable-fly', load: { lift: 'bench', pct: 0.15 }, sets: 3, reps: 12, intensity: 'rir' },
            { slug: 'dip', sets: 3, reps: 10 },
        ],
    },
    {
        label: 'Tirón',
        dayOffset: 3,
        exercises: [
            { slug: 'conventional-deadlift', load: { lift: 'deadlift', pct: 0.78 }, sets: 3, reps: 4 },
            { slug: 'barbell-row', load: { lift: 'row', pct: 0.7 }, sets: 4, reps: 8 },
            { slug: 'lat-pulldown', load: { lift: 'row', pct: 0.6 }, sets: 3, reps: 10, repsMax: 12, intensity: 'rir' },
            { slug: 'pull-up', sets: 3, reps: 8, intensity: 'rir' },
        ],
    },
    {
        label: 'Hombro y brazo',
        dayOffset: 4,
        exercises: [
            { slug: 'overhead-press', load: { lift: 'press', pct: 0.72 }, sets: 4, reps: 6 },
            { slug: 'machine-lateral-raise', load: { lift: 'press', pct: 0.4 }, sets: 3, reps: 15, intensity: 'rir' },
            { slug: 'dumbbell-curl', load: { lift: 'press', pct: 0.22 }, sets: 3, reps: 10, repsMax: 12 },
            { slug: 'cable-crunch', load: { lift: 'press', pct: 0.6 }, sets: 3, reps: 15, intensity: 'rir' },
        ],
    },
]

const FREE_WEEKS = 10
/** The active block is in its third week; the finished one ended right before it. */
const CURRENT_WEEK = 3

/**
 * Training for the demo admin: the account to open when any screen needs data.
 * Beyond a regular history it holds one mesocycle per status and one session per
 * situation the UI has to render (see `edgeCaseSessions`).
 */
export async function seedAdminTraining(tx: Transaction, userId: string, now: Date): Promise<number> {
    const exerciseId = await loadExercises(
        tx,
        PROGRAM.flatMap((day) => day.exercises.map((exercise) => exercise.slug)),
    )
    const monday = startOfWeek(now)
    const mondayOf = (weekOffset: number): Date => new Date(monday.getTime() + weekOffset * 7 * DAY_MS)
    const sessions: SessionSpec[] = []

    const addWeek = (weekOffset: number, progress: number, mesocycle?: { id: string; week: number }): void => {
        PROGRAM.forEach((day, dayIndex) => {
            sessions.push(
                programSession({
                    userId,
                    day,
                    performedAt: trainingTime(new Date(mondayOf(weekOffset).getTime() + day.dayOffset * DAY_MS)),
                    now,
                    maxes: MAXES,
                    progress,
                    mesocycle,
                    // One missed set every fourth week, on a different lift each time.
                    failLastTopSet: weekOffset % 4 === 0 && dayIndex === Math.abs(weekOffset / 4) % PROGRAM.length,
                }),
            )
        })
    }

    const activeStart = 1 - CURRENT_WEEK
    const completedStart = activeStart - MESOCYCLE_WEEKS
    const freeStart = completedStart - FREE_WEEKS

    for (let week = 0; week < FREE_WEEKS; week++) {
        addWeek(freeStart + week, 0.85 + (0.1 * week) / FREE_WEEKS)
    }

    const block = { ownerId: userId, program: PROGRAM }
    const completedId = await insertMesocycle(tx, exerciseId, {
        ...block,
        name: 'Bloque de volumen',
        goal: 'Acumular volumen',
        status: 'completed',
        startDate: mondayOf(completedStart),
        maxes: scale(MAXES, 0.95),
    })
    for (let week = 1; week <= MESOCYCLE_WEEKS; week++) {
        addWeek(completedStart + week - 1, 0.95 * mesocycleProgress(week), { id: completedId, week })
    }

    // Its last week is left ungenerated, so that flow can be tried too.
    const activeId = await insertMesocycle(tx, exerciseId, {
        ...block,
        name: 'Bloque de fuerza',
        goal: 'Subir el total de básicos',
        status: 'active',
        startDate: mondayOf(activeStart),
        maxes: MAXES,
    })
    for (let week = 1; week <= CURRENT_WEEK; week++) {
        addWeek(activeStart + week - 1, mesocycleProgress(week), { id: activeId, week })
    }

    await insertMesocycle(tx, exerciseId, {
        ...block,
        name: 'Bloque de peaking (borrador)',
        goal: 'Llegar fresco a competición',
        status: 'draft',
        maxes: scale(MAXES, 1.05),
    })
    await insertMesocycle(tx, exerciseId, {
        ...block,
        name: 'Bloque antiguo',
        goal: 'Adaptación',
        status: 'archived',
        startDate: mondayOf(freeStart - MESOCYCLE_WEEKS),
        maxes: scale(MAXES, 0.8),
    })

    for (const day of PROGRAM) {
        await insertTemplate(tx, exerciseId, {
            ownerId: userId,
            scope: 'personal',
            day,
            maxes: MAXES,
            notes: 'Calentar 10 minutos antes de empezar.',
        })
    }

    return insertSessions(tx, exerciseId, [...sessions, ...edgeCaseSessions(userId, now)])
}

/** One session per state that regular training does not produce. */
function edgeCaseSessions(userId: string, now: Date): SessionSpec[] {
    const daysFromNow = (days: number): Date => new Date(now.getTime() + days * DAY_MS)

    return [
        {
            userId,
            status: 'planned',
            performedAt: daysFromNow(1),
            notes: 'Planificada: objetivos en rango y sin nada registrado',
            exercises: [
                {
                    slug: 'bench-press',
                    notes: 'Pausa de un segundo en el pecho.',
                    sets: [
                        { planned: { weight: [80, 85], reps: [4, 6], rpe: [7, 8] } },
                        { planned: { weight: [80, 85], reps: [4, 6], rpe: [7, 8] } },
                    ],
                },
                { slug: 'cable-fly', sets: [{ planned: { reps: [12, 15], rir: [1, 2] } }] },
            ],
        },
        {
            userId,
            status: 'planned',
            performedAt: daysFromNow(2),
            notes: 'Planificada: vacía, sin ejercicios',
            exercises: [],
        },
        {
            userId,
            status: 'planned',
            performedAt: new Date(now.getTime() - 60 * 60 * 1000),
            notes: 'En curso: series hechas, fallidas y pendientes',
            exercises: [
                {
                    slug: 'back-squat',
                    sets: [
                        {
                            planned: { weight: [115, 115], reps: [5, 5], rpe: [7, 8] },
                            done: { weight: 115, reps: 5, rpe: 7.5, outcome: 'success' },
                        },
                        {
                            planned: { weight: [120, 120], reps: [5, 5], rpe: [8, 9] },
                            done: { weight: 120, reps: 3, rpe: 10, outcome: 'failed' },
                            notes: 'Perdí la tensión abajo.',
                        },
                        { planned: { weight: [115, 115], reps: [5, 5], rpe: [8, 9] } },
                    ],
                },
                { slug: 'leg-press', sets: [{ planned: { weight: [160, 170], reps: [10, 12], rir: [1, 3] } }] },
            ],
        },
        {
            userId,
            status: 'planned',
            performedAt: daysFromNow(-9),
            notes: 'Planificada y no realizada',
            exercises: [
                {
                    slug: 'overhead-press',
                    sets: [{ planned: { weight: [47.5, 47.5], reps: [6, 6], rpe: [7, 8] } }],
                },
            ],
        },
        {
            userId,
            status: 'completed',
            performedAt: daysFromNow(-5),
            notes: 'Libre: registrada sin plan previo',
            exercises: [
                {
                    slug: 'conventional-deadlift',
                    notes: 'Con cinturón desde la segunda serie.',
                    sets: [
                        { done: { weight: 142.5, reps: 3, outcome: 'success' }, notes: 'Sin intensidad anotada.' },
                        { done: { weight: 160, reps: 1, rpe: 8, outcome: 'success' } },
                        { done: { outcome: 'failed' }, notes: 'No despegó del suelo.' },
                    ],
                },
                { slug: 'pull-up', sets: [{ done: { reps: 9, rir: 1, outcome: 'success' } }] },
                // 50 lb, the way the API stores a weight typed in pounds.
                { slug: 'dumbbell-curl', sets: [{ done: { weight: 22.68, reps: 8, rir: 0, outcome: 'success' } }] },
            ],
        },
        {
            userId,
            status: 'completed',
            performedAt: daysFromNow(-12),
            notes: 'Terminada dejando una serie sin hacer',
            exercises: [
                {
                    slug: 'barbell-row',
                    sets: [
                        {
                            planned: { weight: [65, 70], reps: [8, 10], rir: [1, 3] },
                            done: { weight: 67.5, reps: 9, rir: 2, outcome: 'success' },
                        },
                        { planned: { weight: [65, 70], reps: [8, 10], rir: [1, 3] } },
                    ],
                },
            ],
        },
    ]
}

function scale(maxes: OneRepMaxes, factor: number): OneRepMaxes {
    return {
        squat: maxes.squat * factor,
        bench: maxes.bench * factor,
        deadlift: maxes.deadlift * factor,
        press: maxes.press * factor,
        row: maxes.row * factor,
    }
}
