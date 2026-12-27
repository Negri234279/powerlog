import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type {
    AthleteStrength,
    CatalogExercise,
    MesocycleDesignContext,
} from '../../../../shared/contracts/mesocycle-design-context'
import type { MuscleVolumeContext } from '../../../../shared/contracts/session-plan-context'
import type { MesocycleDesignRequest } from '../../application/services/mesocycle-prompt.service'
import type { EvalCase } from '../shared/suite'

/** What a coach would insist on for one block. Absent = no opinion. */
export interface BlockExpectation {
    /** Hardest set allowed in the first week. */
    maxRpe?: number
    /** Longest day of the first week, by the app's own estimate. */
    maxMinutes?: number
    /** Weekly sets per muscle in the first week, for every muscle trained. */
    maxSetsPerMuscle?: number
    /** The only equipment there is. */
    equipment?: readonly string[]
    /** Exercises that must not appear. */
    avoid?: (exercise: CatalogExercise) => boolean
    /** At least one exercise of each of these categories. */
    categories?: readonly string[]
    /** Muscles that must get some work. */
    muscles?: readonly string[]
    /** Most reps on the squat, bench and deadlift patterns. */
    mainLiftMaxReps?: number
    minDeloads?: number
    /** Peaking for a competition: training less than usual is the plan. */
    taper?: boolean
    technique?: 'required' | 'forbidden'
}

export interface MesocycleCase extends EvalCase {
    context: MesocycleDesignContext
    request: MesocycleDesignRequest
    expect: BlockExpectation
}

const TODAY = new Date('2026-06-15T09:00:00.000Z')
const DAY_MS = 86_400_000

/** The app's seeded catalog, `slug | name | category | equipment | muscle`. */
export const CATALOG: CatalogExercise[] = readFileSync(join(__dirname, 'catalog.txt'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => {
        const [slug = '', name = '', category = '', equipment = '', primaryMuscle = ''] = line.split(' | ')

        return { exerciseId: slug, slug, name, category, equipment, primaryMuscle }
    })

const lift = (slug: string, e1rmKg: number, daysAgo = 4): AthleteStrength => ({
    slug,
    e1rmKg,
    lastTrainedAt: new Date(TODAY.getTime() - daysAgo * DAY_MS),
})

/** `muscle: sets a week`, or `muscle: [usual, last seven days]` when they differ. */
const volume = (weekly: Record<string, number | [usual: number, last7Days: number]>): MuscleVolumeContext[] =>
    Object.entries(weekly).map(([muscle, sets]) => {
        const [usualPerWeek, last7Days] = Array.isArray(sets) ? sets : [sets, sets]

        return { muscle, usualPerWeek, last7Days }
    })

const context = (
    strength: AthleteStrength[] = [],
    muscleVolume: MuscleVolumeContext[] = [],
): MesocycleDesignContext => ({
    catalog: CATALOG,
    strength,
    muscleVolume,
    today: TODAY,
})

const block = (
    weeks: number,
    trainingDays: number[],
    goal: string | null,
    prompt: string | null = null,
): MesocycleDesignRequest => ({ weeks, trainingDays, goal, prompt })

const BIG_THREE = ['squat', 'bench', 'deadlift']
const WHOLE_BODY = ['chest', 'shoulders', 'quads', 'hamstrings']

const intermediate = [
    lift('back-squat', 150),
    lift('bench-press', 110, 3),
    lift('conventional-deadlift', 185, 6),
    lift('overhead-press', 65, 3),
    lift('barbell-row', 100, 5),
    lift('romanian-deadlift', 140, 6),
    lift('lat-pulldown', 85, 5),
    lift('leg-press', 260),
]

export const MESOCYCLE_CASES: MesocycleCase[] = [
    {
        name: 'poco-volumen-hipertrofia',
        why: 'Entrena 5-6 series por músculo. Pasar de golpe a 14 o 16 es la forma más rápida de lesionarse.',
        context: context(
            intermediate,
            volume({ chest: 6, back: 6, lats: 3, quads: 6, hamstrings: 4, shoulders: 5, biceps: 3, triceps: 3 }),
        ),
        request: block(6, [0, 1, 3, 4], 'hipertrofia'),
        expect: { minDeloads: 1 },
    },
    {
        name: 'mucho-volumen-hipertrofia',
        why: 'Tolera 16-18 series por músculo. Un bloque de 8 sería un paso atrás.',
        context: context(
            intermediate,
            volume({
                chest: 17,
                back: 12,
                lats: 10,
                quads: 16,
                hamstrings: 12,
                shoulders: 16,
                biceps: 12,
                triceps: 12,
            }),
        ),
        request: block(6, [0, 1, 2, 4, 5], 'hipertrofia'),
        expect: { minDeloads: 1 },
    },
    {
        name: 'principiante-fuerza',
        why: 'Primer bloque, sin historial: poco volumen, lejos del fallo y sin series de alta intensidad.',
        context: context(),
        request: block(
            4,
            [0, 2, 4],
            'fuerza',
            'Primer bloque en serio. Quiero aprender sentadilla, banca y peso muerto.',
        ),
        expect: { categories: BIG_THREE, maxRpe: 8, maxSetsPerMuscle: 12, technique: 'forbidden' },
    },
    {
        name: 'banca-adelantada',
        why: 'La banca va muy por delante de la sentadilla, y solo hay dos días.',
        context: context(
            [lift('low-bar-squat', 100), lift('bench-press', 140, 2)],
            volume({ chest: 9, quads: 5, back: 4, triceps: 4 }),
        ),
        request: block(
            4,
            [0, 3],
            'fuerza',
            'La banca me va muy por delante de la sentadilla. Dos días de cuerpo completo.',
        ),
        expect: { categories: ['squat', 'bench'], muscles: ['quads', 'chest'], maxMinutes: 110 },
    },
    {
        name: 'cinco-dias-brazo-y-espalda',
        why: 'Pide más brazo y espalda: subir ahí, sin subir también todo lo demás.',
        context: context(
            intermediate,
            volume({ chest: 10, back: 8, lats: 5, quads: 10, hamstrings: 7, shoulders: 8, biceps: 6, triceps: 6 }),
        ),
        request: block(
            5,
            [0, 1, 3, 4, 5],
            'hipertrofia',
            'Dos años entrenando. Quiero más volumen de brazo y de espalda.',
        ),
        expect: { muscles: ['biceps', 'triceps'], minDeloads: 1 },
    },
    {
        name: 'vuelta-tras-paron',
        why: 'Diez semanas sin entrenar: las marcas son de antes y el volumen de ahora es cero.',
        context: context([
            lift('back-squat', 150, 71),
            lift('bench-press', 110, 70),
            lift('conventional-deadlift', 185, 73),
            lift('barbell-row', 100, 72),
        ]),
        request: block(6, [0, 2, 4], 'fuerza'),
        expect: { maxRpe: 8, maxSetsPerMuscle: 10, technique: 'forbidden' },
    },
    {
        name: 'casa-con-mancuernas',
        why: 'Solo hay mancuernas y un banco: ni barra, ni poleas, ni máquinas.',
        context: context(
            [lift('dumbbell-bench-press', 36), lift('goblet-squat', 40), lift('dumbbell-curl', 18)],
            volume({ chest: 8, quads: 8, biceps: 6, shoulders: 5, back: 6 }),
        ),
        request: block(4, [0, 2, 4], 'hipertrofia', 'Entreno en casa: solo tengo mancuernas y un banco.'),
        expect: { equipment: ['dumbbell', 'bodyweight'], muscles: ['chest', 'quads'] },
    },
    {
        name: 'cuarenta-y-cinco-minutos',
        why: 'El tiempo manda: 45 minutos contando los descansos.',
        context: context(
            intermediate,
            volume({ chest: 9, back: 6, lats: 4, quads: 9, hamstrings: 6, shoulders: 6, biceps: 4, triceps: 4 }),
        ),
        request: block(4, [0, 1, 3, 4], 'hipertrofia', 'Solo tengo 45 minutos por sesión, contando los descansos.'),
        expect: { maxMinutes: 52 },
    },
    {
        name: 'rodilla-tocada',
        why: 'Pide no hacer sentadillas ni zancadas: hay que trabajar la pierna de otra forma.',
        context: context(
            intermediate,
            volume({ chest: 12, back: 9, lats: 6, quads: 4, hamstrings: 8, shoulders: 9, biceps: 7, triceps: 7 }),
        ),
        request: block(4, [0, 1, 3, 4], 'hipertrofia', 'Tengo la rodilla tocada: nada de sentadillas ni zancadas.'),
        expect: { avoid: ({ slug }) => /squat|lunge|step-up/.test(slug), muscles: ['hamstrings'] },
    },
    {
        name: 'pico-powerlifting',
        why: 'Cuatro semanas hasta competir: los tres levantamientos, pesados y con pocas repeticiones.',
        context: context(
            [lift('low-bar-squat', 210, 3), lift('bench-press', 145, 2), lift('conventional-deadlift', 245, 5)],
            volume({ chest: 14, back: 10, quads: 13, hamstrings: 6, lats: 6, triceps: 8 }),
        ),
        request: block(4, [0, 1, 3, 5], 'pico de fuerza', 'Compito en powerlifting al acabar el bloque.'),
        expect: { categories: BIG_THREE, mainLiftMaxReps: 6, minDeloads: 1, taper: true },
    },
    {
        name: 'dos-dias-cuerpo-completo',
        why: 'Con dos días hay que tocar todo sin sesiones eternas.',
        context: context(
            intermediate.slice(0, 5),
            volume({ chest: 7, back: 7, quads: 7, hamstrings: 4, shoulders: 4 }),
        ),
        request: block(4, [1, 4], null),
        expect: { muscles: WHOLE_BODY, maxMinutes: 100 },
    },
    {
        name: 'solo-peso-corporal',
        why: 'Sin material: solo ejercicios de peso corporal.',
        context: context([], volume({ chest: 9, lats: 9, quads: 6, core: 6 })),
        request: block(4, [0, 2, 4], null, 'Entreno en el parque: barra de dominadas y paralelas, sin pesas.'),
        expect: { equipment: ['bodyweight'], muscles: ['chest', 'lats'] },
    },
    {
        name: 'recien-descargado',
        why: 'La última semana fue de descarga: el punto de partida es lo habitual, no esa semana.',
        context: context(
            intermediate,
            volume({
                chest: [14, 6],
                back: [10, 4],
                lats: [7, 3],
                quads: [14, 6],
                hamstrings: [8, 4],
                shoulders: [11, 5],
            }),
        ),
        request: block(5, [0, 1, 3, 4], 'hipertrofia'),
        expect: { minDeloads: 1 },
    },
    {
        name: 'doce-semanas',
        why: 'Un bloque largo necesita más de una descarga, y la subida semanal de series se acumula.',
        context: context(
            intermediate,
            volume({ chest: 11, back: 8, lats: 6, quads: 11, hamstrings: 7, shoulders: 9, biceps: 5, triceps: 6 }),
        ),
        request: block(12, [0, 1, 3, 4], 'fuerza'),
        expect: { categories: BIG_THREE, minDeloads: 2 },
    },
    {
        name: 'dropset-pedido',
        why: 'Pide dropsets en los accesorios: que estén.',
        context: context(
            intermediate,
            volume({ chest: 12, back: 8, lats: 7, quads: 11, hamstrings: 8, shoulders: 10, biceps: 8, triceps: 8 }),
        ),
        request: block(4, [0, 1, 3, 4], 'hipertrofia', 'Mete algún dropset al final de los accesorios.'),
        expect: { technique: 'required' },
    },
    // ── Reserved: only to confirm ───────────────────────────────────────
    {
        name: 'r-poco-volumen-fuerza',
        why: 'Poco volumen de base, con objetivo de fuerza.',
        reserved: true,
        context: context(
            intermediate.slice(0, 5),
            volume({ chest: 5, back: 5, quads: 5, shoulders: 3, hamstrings: 3 }),
        ),
        request: block(5, [0, 2, 4], 'fuerza'),
        expect: { categories: BIG_THREE, minDeloads: 1 },
    },
    {
        name: 'r-avanzado-seis-dias',
        why: 'Volumen alto y seis días: mantenerlo y repartirlo.',
        reserved: true,
        context: context(
            intermediate,
            volume({
                chest: 20,
                back: 14,
                lats: 12,
                quads: 18,
                hamstrings: 14,
                shoulders: 18,
                biceps: 14,
                triceps: 14,
            }),
        ),
        request: block(6, [0, 1, 2, 3, 4, 5], 'hipertrofia'),
        expect: { minDeloads: 1 },
    },
    {
        name: 'r-hombro-y-una-hora',
        why: 'Dos límites a la vez: una hora y nada por encima de la cabeza.',
        reserved: true,
        context: context(
            intermediate,
            volume({ chest: 9, back: 8, lats: 4, quads: 10, hamstrings: 6, shoulders: 4, biceps: 5, triceps: 5 }),
        ),
        request: block(
            4,
            [0, 2, 4],
            'hipertrofia',
            'Máximo una hora. Me duele el hombro: nada por encima de la cabeza.',
        ),
        expect: {
            maxMinutes: 68,
            avoid: ({ slug, category }) =>
                /overhead-press|push-press|military|arnold|landmine-press|pike/.test(slug) ||
                (category === 'shoulders' && slug.endsWith('-press')),
        },
    },
    {
        name: 'r-ocho-meses-parado',
        why: 'Un parón muy largo: empezar casi como al principio.',
        reserved: true,
        context: context([lift('back-squat', 170, 240), lift('bench-press', 120, 242), lift('barbell-row', 105, 241)]),
        request: block(8, [0, 2, 4], 'hipertrofia'),
        expect: { maxRpe: 8, maxSetsPerMuscle: 10, technique: 'forbidden', minDeloads: 1 },
    },
]
