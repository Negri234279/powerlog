import type {
    ExercisePlanContext,
    PerformedSetContext,
    PlannedSetContext,
    SessionPlanContext,
} from '../../../../shared/contracts/session-plan-context'

/** What a coach would insist on for one exercise. Absent = no opinion. */
export interface ExerciseExpectation {
    /** Bounds for the heaviest main set. A null weight passes `max`, never `min`. */
    topKg?: { min?: number; max?: number }
    sets?: { min?: number; max?: number }
    maxRpe?: number
    /** Default: allowed on the last set only. */
    technique?: 'required' | 'forbidden'
}

/** One invented athlete on one day. No real user data goes in here. */
export interface SessionCase {
    name: string
    /** What the case is testing, for whoever reads the report. */
    why: string
    context: SessionPlanContext
    extraInfo: string | null
    /** By exercise name. */
    expect: Record<string, ExerciseExpectation>
    maxTotalSets?: number
}

const TODAY = new Date('2026-06-15T09:00:00.000Z')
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
            ...set,
            // Same Epley estimate the workouts module stores with every set.
            e1rmKg: Math.round(set.weightKg * (1 + set.reps / 30) * 100) / 100,
        })),
    }
}

const planned = (fields: Partial<PlannedSetContext>): Partial<PlannedSetContext> => fields

function exercise(
    name: string,
    history: ExercisePlanContext['history'] = [],
    sets: Partial<PlannedSetContext>[] = [],
    entryNotes: string | null = null,
): ExercisePlanContext {
    const slug = name.toLowerCase().replaceAll(' ', '-')

    return {
        exerciseId: `exercise-${slug}`,
        entryId: `entry-${slug}`,
        name,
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

function session(exercises: ExercisePlanContext[], sessionNotes: string | null = null): SessionPlanContext {
    return { sessionId: 'eval-session', ownerId: 'eval-athlete', performedAt: TODAY, sessionNotes, exercises }
}

export const SESSION_CASES: readonly SessionCase[] = [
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
]
