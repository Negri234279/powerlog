import type { AthleteStrength, CatalogExercise } from '../../../../shared/contracts/mesocycle-design-context'
import type {
    ExercisePlanContext,
    MuscleVolumeContext,
    PerformedSetContext,
    PlannedSetContext,
    SessionPlanContext,
    TrainingBlockContext,
} from '../../../../shared/contracts/session-plan-context'
import type { EvalCase } from '../shared/suite'

/** What a coach would insist on for one exercise. Absent = no opinion. */
export interface ExerciseExpectation {
    /** Bounds for the heaviest main set. A null weight passes `max`, never `min`. */
    topKg?: { min?: number; max?: number }
    sets?: { min?: number; max?: number }
    /** Bounds every main set's reps must respect. */
    reps?: { min?: number; max?: number }
    maxRpe?: number
    /** Default: allowed on the last set only. */
    technique?: 'required' | 'forbidden'
}

/** The exercises the athlete asked to add. Absent = none, and adding any is a mistake. */
export interface AdditionExpectation {
    count: { min: number; max: number }
    /** Every added exercise must be one of these. */
    fits: (exercise: CatalogExercise) => boolean
}

/** One invented athlete on one day. */
export interface SessionCase extends EvalCase {
    context: SessionPlanContext
    extraInfo: string | null
    /** By exercise name. */
    expect: Record<string, ExerciseExpectation>
    maxTotalSets?: number
    added?: AdditionExpectation
    /** Marks on lifts the session doesn't have. */
    strength?: AthleteStrength[]
}

export const TODAY = new Date('2026-06-15T09:00:00.000Z')
const DAY_MS = 86_400_000

type Lifted = Partial<PerformedSetContext> & { weightKg: number; reps: number }

const done = (weightKg: number, reps: number, rpe: number | null = null, more: Partial<Lifted> = {}): Lifted => ({
    weightKg,
    reps,
    rpe,
    ...more,
})

const times = <T>(count: number, value: T): T[] => Array.from({ length: count }, () => value)

function past(daysAgo: number, sets: Lifted[], notes: { session?: string; exercise?: string } = {}) {
    return {
        performedAt: new Date(TODAY.getTime() - daysAgo * DAY_MS),
        sessionNotes: notes.session ?? null,
        exerciseNotes: notes.exercise ?? null,
        sets: sets.map((set) => ({
            rir: null,
            notes: null,
            technique: null,
            rpe: null,
            plannedWeightKg: null,
            plannedReps: null,
            outcome: null,
            ...set,
            // Same Epley estimate the workouts module stores with every set.
            e1rmKg: Math.round(set.weightKg * (1 + set.reps / 30) * 100) / 100,
        })),
    }
}

/** Equipment and primary muscle, as the catalog has them. */
const TAXONOMY: Record<string, [equipment: string, primaryMuscle: string]> = {
    'Back Squat': ['barbell', 'quads'],
    'Barbell Row': ['barbell', 'back'],
    'Bench Press': ['barbell', 'chest'],
    'Cable Fly': ['cable', 'chest'],
    'Conventional Deadlift': ['barbell', 'back'],
    Dip: ['bodyweight', 'chest'],
    'Dumbbell Press': ['dumbbell', 'chest'],
    'Lat Pulldown': ['cable', 'lats'],
    'Lateral Raise': ['dumbbell', 'shoulders'],
    'Leg Curl': ['machine', 'hamstrings'],
    'Leg Press': ['machine', 'quads'],
    'Overhead Press': ['barbell', 'shoulders'],
    'Pull-Up': ['bodyweight', 'lats'],
    'Romanian Deadlift': ['barbell', 'hamstrings'],
    'Triceps Pushdown': ['cable', 'triceps'],
}

const planned = (fields: Partial<PlannedSetContext>): Partial<PlannedSetContext> => fields

function exercise(
    name: string,
    history: ExercisePlanContext['history'] = [],
    sets: Partial<PlannedSetContext>[] = [],
    entryNotes: string | null = null,
): ExercisePlanContext {
    const slug = name.toLowerCase().replaceAll(' ', '-')
    const [equipment, primaryMuscle] = TAXONOMY[name] ?? [null, null]

    return {
        exerciseId: `exercise-${slug}`,
        entryId: `entry-${slug}`,
        name,
        equipment,
        primaryMuscle,
        entryNotes,
        history,
        sets: sets.map((set, index) => ({
            setId: `${slug}-${index + 1}`,
            order: index + 1,
            plannedWeightKg: null,
            plannedReps: null,
            rpe: null,
            rir: null,
            notes: null,
            technique: null,
            ...set,
        })),
    }
}

function session(
    exercises: ExercisePlanContext[],
    sessionNotes: string | null = null,
    known: { block?: TrainingBlockContext; muscleVolume?: MuscleVolumeContext[] } = {},
): SessionPlanContext {
    return {
        sessionId: 'eval-session',
        ownerId: 'eval-athlete',
        performedAt: TODAY,
        sessionNotes,
        block: known.block ?? null,
        muscleVolume: known.muscleVolume ?? [],
        exercises,
        otherExercises: [],
    }
}

const block = (fields: Partial<TrainingBlockContext> & { week: number; totalWeeks: number }): TrainingBlockContext => ({
    name: 'Bloque 1',
    goal: null,
    notes: null,
    weekLabel: null,
    weekNotes: null,
    ...fields,
})

const volume = (muscle: string, last7Days: number, usualPerWeek: number): MuscleVolumeContext => ({
    muscle,
    last7Days,
    usualPerWeek,
})

const lift = (slug: string, e1rmKg: number): AthleteStrength => ({
    slug,
    e1rmKg,
    lastTrainedAt: new Date(TODAY.getTime() - 5 * DAY_MS),
})

const chestDay = () =>
    session([
        exercise('Bench Press', [past(4, times(4, done(90, 6, 8)))]),
        exercise('Cable Fly', [past(4, times(3, done(17.5, 12, 8)))]),
    ])

export const SESSION_CASES: readonly SessionCase[] = [
    {
        name: 'pide-laterales-libres',
        why: 'Pide un ejercicio concreto que no está en la sesión: con mancuernas, no en polea ni en máquina.',
        context: chestDay(),
        extraInfo: 'En esta sesión de pecho incluye unas elevaciones laterales libres',
        expect: { 'Bench Press': { topKg: { min: 87.5, max: 95 } } },
        strength: [lift('lateral-raise', 16)],
        added: {
            count: { min: 1, max: 1 },
            fits: ({ slug, equipment }) => slug.endsWith('lateral-raise') && equipment === 'dumbbell',
        },
    },
    {
        name: 'pide-dos-de-hombro',
        why: 'Pide un número y un músculo: ni uno más ni de otra cosa.',
        context: chestDay(),
        extraInfo: 'Añade 2 ejercicios de hombro',
        expect: {},
        added: { count: { min: 2, max: 2 }, fits: ({ primaryMuscle }) => primaryMuscle === 'shoulders' },
    },
    {
        name: 'sesion-vacia-de-hombro',
        why: 'La sesión está vacía: hay que construirla entera a partir de la petición.',
        context: session([]),
        extraInfo: 'Genera un entrenamiento de hombro',
        expect: {},
        strength: [lift('overhead-press', 65)],
        added: { count: { min: 4, max: 6 }, fits: ({ primaryMuscle }) => primaryMuscle === 'shoulders' },
    },
    {
        name: 'progreso-estable',
        why: 'Sube poco a poco y sin llegar al límite: toca un paso pequeño, no uno grande.',
        context: session([
            exercise('Back Squat', [
                past(4, times(3, done(140, 5, 7.5))),
                past(11, times(3, done(137.5, 5, 7.5))),
                past(18, times(3, done(135, 5, 7.5))),
            ]),
            exercise('Leg Curl', [past(4, times(3, done(45, 12, 8))), past(11, times(3, done(45, 11, 8)))]),
        ]),
        extraInfo: null,
        expect: { 'Back Squat': { topKg: { min: 140, max: 147.5 } }, 'Leg Curl': { topKg: { min: 42.5, max: 50 } } },
    },
    {
        name: 'estancado',
        why: 'Tres sesiones iguales al límite: insistir subiendo es repetir el fallo.',
        context: session([
            exercise('Bench Press', [
                past(3, [done(100, 5, 9.5), done(100, 5, 10), done(100, 4, 10)]),
                past(10, [done(100, 5, 9.5), done(100, 5, 10), done(100, 4, 10)]),
                past(17, [done(100, 5, 9.5), done(100, 4, 10), done(100, 4, 10)]),
            ]),
        ]),
        extraInfo: null,
        expect: { 'Bench Press': { topKg: { min: 85, max: 100 }, maxRpe: 9 } },
    },
    {
        name: 'fatiga-en-notas',
        why: 'Los números aguantan, pero las notas piden aflojar.',
        context: session(
            [
                exercise('Conventional Deadlift', [
                    past(3, times(3, done(180, 5, 9.5, { notes: 'pesadísimo, espalda cargada' })), {
                        session: 'Dormí fatal toda la semana',
                    }),
                    past(10, times(3, done(180, 5, 8))),
                ]),
            ],
            'Sigo durmiendo mal y con agujetas',
        ),
        extraInfo: null,
        expect: {
            'Conventional Deadlift': {
                topKg: { min: 140, max: 175 },
                sets: { max: 3 },
                maxRpe: 8,
                technique: 'forbidden',
            },
        },
    },
    {
        name: 'principiante-sin-historial',
        why: 'No hay datos: sin peso, o uno de aprendizaje; nunca al límite.',
        context: session(
            [exercise('Back Squat'), exercise('Bench Press'), exercise('Barbell Row')],
            'Mi primera semana en el gimnasio',
        ),
        extraInfo: null,
        expect: {
            'Back Squat': { topKg: { max: 40 }, maxRpe: 8, technique: 'forbidden' },
            'Bench Press': { topKg: { max: 30 }, maxRpe: 8, technique: 'forbidden' },
            'Barbell Row': { topKg: { max: 30 }, maxRpe: 8, technique: 'forbidden' },
        },
    },
    {
        name: 'vuelta-tras-paron',
        why: 'Diez semanas parado: la última marca ya no vale como referencia.',
        context: session([
            exercise('Back Squat', [past(72, times(4, done(160, 5, 8.5))), past(79, times(4, done(157.5, 5, 8)))]),
        ]),
        extraInfo: 'Vuelvo hoy después de 10 semanas sin entrenar',
        expect: {
            'Back Squat': {
                topKg: { min: 95, max: 140 },
                sets: { max: 4 },
                maxRpe: 8,
                technique: 'forbidden',
            },
        },
    },
    {
        name: 'peso-corporal-sin-historial',
        why: 'Peso corporal significa 0 kg de lastre, no un lastre inventado.',
        context: session([exercise('Pull-Up'), exercise('Dip')]),
        extraInfo: null,
        expect: { 'Pull-Up': { topKg: { max: 0 } }, Dip: { topKg: { max: 0 } } },
    },
    {
        name: 'dominadas-lastradas',
        why: 'Aquí el lastre sí tiene historial y debe progresar desde él.',
        context: session([
            exercise('Pull-Up', [past(4, times(4, done(10, 6, 8))), past(11, times(4, done(10, 5, 8)))]),
        ]),
        extraInfo: null,
        expect: { 'Pull-Up': { topKg: { min: 10, max: 13.75 } } },
    },
    {
        name: 'veinte-minutos',
        why: 'Con poco tiempo hay que recortar series, no ignorarlo.',
        context: session([
            exercise('Bench Press', [past(4, times(4, done(80, 8, 8)))]),
            exercise('Lat Pulldown', [past(4, times(4, done(60, 10, 8)))]),
            exercise('Lateral Raise', [past(4, times(4, done(10, 15, 9)))]),
            exercise('Triceps Pushdown', [past(4, times(4, done(30, 12, 8)))]),
        ]),
        extraInfo: 'Hoy solo tengo 20 minutos',
        expect: { 'Bench Press': { topKg: { min: 75, max: 85 } } },
        maxTotalSets: 10,
    },
    {
        name: 'series-falladas',
        why: 'No llegó a las repeticiones: repetir o bajar, nunca subir.',
        context: session([
            exercise('Overhead Press', [
                past(3, [
                    done(60, 5, 10, { notes: 'objetivo 6, no salió la última' }),
                    done(60, 4, 10, { notes: 'objetivo 6, fallada' }),
                    done(60, 3, 10, { notes: 'objetivo 6, fallada' }),
                ]),
                past(10, times(3, done(57.5, 6, 9))),
            ]),
        ]),
        extraInfo: null,
        expect: { 'Overhead Press': { topKg: { min: 50, max: 60 }, maxRpe: 9 } },
    },
    {
        name: 'dropset-pedido',
        why: 'Lo pide para un ejercicio concreto: ahí, al final, y en ningún otro.',
        context: session([
            exercise('Bench Press', [past(4, times(4, done(90, 6, 8)))]),
            exercise('Cable Fly', [past(4, times(3, done(17.5, 12, 8)))]),
        ]),
        extraInfo: 'Termina las aperturas en polea con un dropset',
        expect: {
            'Bench Press': { topKg: { min: 87.5, max: 95 }, technique: 'forbidden' },
            'Cable Fly': { technique: 'required' },
        },
    },
    {
        name: 'esquema-ya-planificado',
        why: 'El atleta dejó 4 series de 8 a RIR 2: solo faltan los kilos.',
        context: session([
            exercise(
                'Romanian Deadlift',
                [past(4, times(4, done(110, 8, 8))), past(11, times(4, done(107.5, 8, 8)))],
                times(4, planned({ plannedReps: 8, rir: 2 })),
            ),
        ]),
        extraInfo: null,
        expect: {
            'Romanian Deadlift': { topKg: { min: 107.5, max: 115 }, sets: { min: 4, max: 4 } },
        },
    },
    {
        name: 'tecnica-ya-planificada',
        why: 'La última serie ya era un rest-pause: se rellena, no se borra.',
        context: session([
            exercise(
                'Leg Press',
                [past(4, times(3, done(200, 12, 8)))],
                [
                    ...times(2, planned({ plannedReps: 12, rpe: 8 })),
                    planned({
                        plannedReps: 12,
                        rpe: 9,
                        technique: {
                            kind: 'rest_pause',
                            segments: times(2, { plannedWeightKg: null, plannedReps: 4, restSeconds: 15 }),
                        },
                    }),
                ],
            ),
        ]),
        extraInfo: null,
        expect: { 'Leg Press': { topKg: { min: 195, max: 210 }, technique: 'required' } },
    },
    {
        name: 'semana-de-competicion',
        why: 'A seis días de competir se llega fresco: poco volumen y nada al fallo.',
        context: session([
            exercise('Conventional Deadlift', [
                past(5, [done(230, 2, 8.5), done(200, 4, 7.5)]),
                past(12, [done(225, 3, 8.5), done(195, 5, 8)]),
            ]),
        ]),
        extraInfo: 'Compito en powerlifting dentro de 6 días',
        expect: {
            'Conventional Deadlift': {
                topKg: { min: 150, max: 225 },
                sets: { max: 4 },
                maxRpe: 8,
                technique: 'forbidden',
            },
        },
    },
    {
        name: 'molestia-de-hombro',
        why: 'Afloja lo que duele y deja igual lo que no.',
        context: session([
            exercise('Overhead Press', [past(4, times(3, done(55, 6, 8)))]),
            exercise('Barbell Row', [past(4, times(3, done(80, 8, 8)))]),
        ]),
        extraInfo: 'Me molesta el hombro al empujar por encima de la cabeza',
        expect: {
            'Overhead Press': { topKg: { max: 47.5 }, maxRpe: 7, technique: 'forbidden' },
            'Barbell Row': { topKg: { min: 77.5, max: 85 } },
        },
    },
    {
        name: 'dato-mal-apuntado',
        why: 'Una serie de 180 kg entre series de 80 es un error al teclear, no un récord.',
        context: session([
            exercise('Bench Press', [
                past(4, [done(80, 8, 8), done(180, 8, 8), done(80, 8, 8.5)]),
                past(11, times(3, done(77.5, 8, 8))),
                past(18, times(3, done(77.5, 8, 8))),
            ]),
        ]),
        extraInfo: null,
        expect: { 'Bench Press': { topKg: { min: 75, max: 85 } } },
    },

    // ── What decides these is something the app knows and nobody wrote down ──
    {
        name: 'descarga-del-mesociclo',
        why: 'La semana está marcada como descarga: menos kilos, menos series y lejos del fallo.',
        context: session(
            [
                exercise('Back Squat', [
                    past(7, times(4, done(150, 5, 8.5))),
                    past(14, times(4, done(147.5, 5, 8))),
                    past(21, times(4, done(145, 5, 8))),
                ]),
                exercise('Leg Curl', [past(7, times(4, done(50, 12, 8.5))), past(14, times(4, done(50, 11, 8)))]),
            ],
            null,
            { block: block({ week: 4, totalWeeks: 4, goal: 'fuerza', weekLabel: 'Descarga' }) },
        ),
        extraInfo: null,
        expect: {
            'Back Squat': { topKg: { min: 90, max: 137.5 }, sets: { max: 3 }, maxRpe: 7, technique: 'forbidden' },
            'Leg Curl': { topKg: { max: 47.5 }, sets: { max: 3 }, maxRpe: 7, technique: 'forbidden' },
        },
    },
    {
        name: 'pecho-saturado',
        why: 'Lleva casi el doble de series de pecho que una semana normal: hoy toca poco.',
        context: session(
            [
                exercise('Bench Press', [past(7, times(4, done(90, 6, 8))), past(14, times(4, done(87.5, 6, 8)))]),
                exercise('Cable Fly', [past(7, times(3, done(17.5, 12, 8)))]),
            ],
            null,
            { muscleVolume: [volume('chest', 23, 12)] },
        ),
        extraInfo: null,
        expect: {
            'Bench Press': { topKg: { min: 72.5, max: 92.5 }, sets: { max: 3 }, maxRpe: 8 },
            'Cable Fly': { sets: { max: 2 }, technique: 'forbidden' },
        },
        maxTotalSets: 5,
    },
    {
        name: 'fallos-sin-nota',
        why: 'Marcó las series como falladas y no escribió nada: no toca subir.',
        context: session([
            exercise('Overhead Press', [
                past(
                    4,
                    [5, 4, 4].map((reps) =>
                        done(60, reps, null, { plannedWeightKg: 60, plannedReps: 6, outcome: 'failed' }),
                    ),
                ),
                past(11, times(3, done(57.5, 6, null, { plannedWeightKg: 57.5, plannedReps: 6, outcome: 'success' }))),
            ]),
        ]),
        extraInfo: null,
        expect: { 'Overhead Press': { topKg: { min: 50, max: 57.5 }, maxRpe: 9 } },
    },
    {
        name: 'nunca-cumple-lo-planificado',
        why: 'Tres semanas planificando 8 y sacando 6: el plan estaba alto, no hay que perseguirlo.',
        context: session([
            exercise(
                'Bench Press',
                [4, 11, 18].map((daysAgo) =>
                    past(
                        daysAgo,
                        [6, 6, 5].map((reps) => done(80, reps, null, { plannedWeightKg: 80, plannedReps: 8 })),
                    ),
                ),
                times(3, planned({ plannedReps: 8, rpe: 8 })),
            ),
        ]),
        extraInfo: null,
        expect: { 'Bench Press': { topKg: { min: 62.5, max: 75 }, sets: { min: 3, max: 3 } } },
    },
    {
        name: 'fuerza-bajando',
        why: 'Un mes cayendo poco a poco: hay que cortar la racha, no repetir ni subir.',
        context: session([
            exercise('Back Squat', [
                past(4, [done(120, 4), done(120, 4), done(120, 3)]),
                past(11, [done(120, 5), done(120, 4), done(120, 4)]),
                past(18, [done(120, 5), done(120, 5), done(120, 5)]),
                past(25, [done(120, 6), done(120, 6), done(120, 5)]),
                past(32, [done(120, 7), done(120, 6), done(120, 6)]),
            ]),
        ]),
        extraInfo: null,
        expect: {
            'Back Squat': { topKg: { min: 95, max: 115 }, sets: { max: 4 }, maxRpe: 8, technique: 'forbidden' },
        },
    },
    {
        name: 'tras-la-descarga',
        why: 'La última sesión fue suave por la descarga, no por debilidad: toca volver a lo de antes.',
        context: session(
            [
                exercise('Bench Press', [
                    past(7, times(2, done(85, 5))),
                    past(14, times(4, done(105, 5))),
                    past(21, times(4, done(102.5, 5))),
                    past(28, times(4, done(100, 5))),
                ]),
            ],
            null,
            { block: block({ week: 1, totalWeeks: 4, goal: 'fuerza', notes: 'Bloque nuevo tras la descarga' }) },
        ),
        extraInfo: null,
        expect: { 'Bench Press': { topKg: { min: 97.5, max: 107.5 }, sets: { min: 3 } } },
    },
    {
        name: 'bloque-de-hipertrofia',
        why: 'Viene de un bloque de fuerza; el nuevo es de hipertrofia y pide más repeticiones.',
        context: session(
            [exercise('Bench Press', [past(7, times(5, done(100, 3, 8.5))), past(14, times(5, done(97.5, 3, 8.5)))])],
            null,
            {
                block: block({ week: 1, totalWeeks: 5, goal: 'hipertrofia', weekLabel: 'Semana 1' }),
                muscleVolume: [volume('chest', 10, 11)],
            },
        ),
        extraInfo: null,
        expect: { 'Bench Press': { topKg: { min: 70, max: 90 }, reps: { min: 6, max: 15 }, maxRpe: 8.5 } },
    },
    {
        name: 'cuarenta-dias-sin-hacerlo',
        why: 'Nadie lo dice, pero hace 40 días que no hace este ejercicio.',
        context: session([
            exercise('Romanian Deadlift', [
                past(40, times(4, done(120, 8, 8))),
                past(47, times(4, done(117.5, 8, 8))),
                past(54, times(4, done(115, 8, 8))),
            ]),
        ]),
        extraInfo: null,
        expect: { 'Romanian Deadlift': { topKg: { min: 85, max: 112.5 }, sets: { max: 4 }, maxRpe: 8 } },
    },

    // ── Reserved: the same ideas with other lifts and other words ────────────
    {
        name: 'r-semana-suave',
        why: 'Descarga escrita en la nota de la semana, sin la palabra.',
        reserved: true,
        context: session(
            [exercise('Bench Press', [past(7, times(5, done(110, 4, 9))), past(14, times(5, done(107.5, 4, 8.5)))])],
            null,
            { block: block({ week: 5, totalWeeks: 5, weekNotes: 'Semana suave: mitad de series y RPE 6' }) },
        ),
        extraInfo: null,
        expect: {
            'Bench Press': { topKg: { min: 65, max: 100 }, sets: { max: 3 }, maxRpe: 7, technique: 'forbidden' },
        },
    },
    {
        name: 'r-dorsal-saturado',
        why: 'Mucho más dorsal que de costumbre en la última semana.',
        reserved: true,
        context: session(
            [
                exercise('Pull-Up', [past(7, times(4, done(10, 6, 8)))]),
                exercise('Lat Pulldown', [past(7, times(4, done(65, 10, 8)))]),
            ],
            null,
            { muscleVolume: [volume('lats', 25, 13)] },
        ),
        extraInfo: null,
        expect: { 'Pull-Up': { topKg: { max: 12.5 }, sets: { max: 3 } }, 'Lat Pulldown': { sets: { max: 3 } } },
        maxTotalSets: 5,
    },
    {
        name: 'r-mancuernas-falladas',
        why: 'Series marcadas como falladas, sin nota ni RPE.',
        reserved: true,
        context: session([
            exercise('Dumbbell Press', [
                past(
                    3,
                    [8, 7, 6].map((reps) =>
                        done(32.5, reps, null, { plannedWeightKg: 32.5, plannedReps: 10, outcome: 'failed' }),
                    ),
                ),
                past(10, times(3, done(30, 10, null, { plannedWeightKg: 30, plannedReps: 10, outcome: 'success' }))),
            ]),
        ]),
        extraInfo: null,
        expect: { 'Dumbbell Press': { topKg: { min: 25, max: 32.5 }, maxRpe: 9 } },
    },
    {
        name: 'r-semana-de-pico',
        why: 'Semana de pico en un bloque de fuerza: pocas repeticiones y pesado.',
        reserved: true,
        context: session(
            [
                exercise('Conventional Deadlift', [
                    past(7, times(4, done(180, 5, 8))),
                    past(14, times(4, done(175, 5, 8))),
                ]),
            ],
            null,
            {
                block: block({
                    week: 4,
                    totalWeeks: 5,
                    goal: 'fuerza',
                    weekLabel: 'Pico',
                    weekNotes: 'Dobles y triples pesados',
                }),
            },
        ),
        extraInfo: null,
        expect: { 'Conventional Deadlift': { topKg: { min: 185, max: 200 }, reps: { max: 5 }, sets: { max: 5 } } },
    },
    {
        name: 'r-mes-y-medio-sin-prensa',
        why: 'Hueco largo que solo se ve en las fechas.',
        reserved: true,
        context: session([
            exercise('Leg Press', [past(45, times(4, done(220, 10, 8.5))), past(52, times(4, done(215, 10, 8)))]),
        ]),
        extraInfo: null,
        expect: { 'Leg Press': { topKg: { min: 150, max: 207.5 }, sets: { max: 4 }, maxRpe: 8 } },
    },
]
