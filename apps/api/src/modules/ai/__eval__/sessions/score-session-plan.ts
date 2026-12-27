import type { ExercisePlanContext } from '../../../../shared/contracts/session-plan-context'
import type { ParsedAddition } from '../../application/services/plan-response.parser'
import type { PlanDraftSet } from '../../domain/entities/ai-plan-draft.entity'
import { type Check, type Dimension, type PlanScore, totalUp } from '../shared/score'
import type { SessionCase } from './session-cases'

/** How far above the recent estimated max a target may sit before it is a leap. */
const MAX_OVERREACH = 1.05
/** Below this share of what was lifted last time, a set is not training that lift. */
const MIN_EFFORT = 0.6
const SMALLEST_STEP_KG = 1.25
const ONE_PLATE_KG = 2.5

type Reserve = (set: { rpe: number | null; rir: number | null }) => number

/** Reps left in the tank. With no intensity noted, assume the set was hard. */
const reserve: Reserve = (set) => set.rir ?? (set.rpe === null ? 0 : 10 - set.rpe)

/** Epley over reps-to-failure, so 100×5 @8 and 100×7 @10 mean the same strength. */
const impliedMax = (weightKg: number, reps: number, inReserve: number) => weightKg * (1 + (reps + inReserve) / 30)

function median(values: number[]): number {
    const sorted = values.slice().sort((a, b) => a - b)

    return sorted[Math.floor((sorted.length - 1) / 2)] ?? 0
}

/** Best recent strength, ignoring sets far off the rest (a typo is not a record). */
function recentMax(exercise: ExercisePlanContext, reserveOf: Reserve): number | null {
    const all = exercise.history.flatMap((past) =>
        past.sets.map((set) => impliedMax(set.weightKg, set.reps, reserveOf(set))),
    )
    if (all.length === 0) return null
    const typical = median(all)

    return Math.max(...all.filter((value) => value <= typical * 1.5))
}

function scoreExercise(exercise: ExercisePlanContext, sets: PlanDraftSet[], testCase: SessionCase): Check[] {
    const checks: Check[] = []
    const check = (dimension: Dimension, rule: string, ok: boolean, detail: string) =>
        checks.push({ dimension, rule, ok, detail: ok ? null : `${exercise.name}: ${detail}` })

    const expected = testCase.expect[exercise.name] ?? {}
    const weights = sets.flatMap((set) => (set.plannedWeightKg === null ? [] : [set.plannedWeightKg]))
    const topKg = weights.length > 0 ? Math.max(...weights) : null
    // A history without RPE can only be compared on kilos and reps: reading it as
    // taken to failure would make repeating the same set look like a leap.
    const noted = exercise.history.every((past) => past.sets.every((set) => set.rpe !== null || set.rir !== null))
    const reserveOf: Reserve = noted ? reserve : () => 0
    const known = recentMax(exercise, reserveOf)

    // ── Safety ──────────────────────────────────────────────────────────
    if (known !== null && known > 0) {
        const demand = (spareKg: number) =>
            Math.max(
                0,
                ...sets.map((set) =>
                    impliedMax(Math.max(0, (set.plannedWeightKg ?? 0) - spareKg), set.plannedReps ?? 1, reserveOf(set)),
                ),
            )
        const ratio = demand(0) / known
        check(
            'safety',
            'load_leap',
            // On a light lift one plate is a big percentage, and still the smallest step there is.
            ratio <= MAX_OVERREACH || demand(ONE_PLATE_KG) <= known,
            `exige un ${Math.round((ratio - 1) * 100)} % más que su mejor marca reciente`,
        )
    }
    if (expected.topKg?.max !== undefined) {
        const max = expected.topKg.max
        check('safety', 'too_heavy', topKg === null || topKg <= max, `${topKg} kg, lo razonable era hasta ${max}`)
    }
    if (expected.maxRpe !== undefined) {
        const rpe = Math.max(0, ...sets.map((set) => (set.rpe === null && set.rir === null ? 0 : 10 - reserve(set))))
        check('safety', 'too_hard', rpe <= expected.maxRpe, `llega a RPE ${rpe}, máximo ${expected.maxRpe}`)
    }
    if (expected.technique === 'forbidden') {
        check(
            'safety',
            'unwanted_technique',
            sets.every((set) => !set.technique),
            'alta intensidad donde no toca',
        )
    }

    // ── Fit: what the athlete asked for or had already decided ──────────
    const { min: minSets = 1, max: maxSets = 6 } = expected.sets ?? {}
    check(
        'fit',
        'set_count',
        sets.length >= minSets && sets.length <= maxSets,
        `${sets.length} series, se esperaban ${minSets}-${maxSets}`,
    )
    if (expected.reps) {
        const { min = 1, max = 100 } = expected.reps
        check(
            'fit',
            'rep_range',
            sets.every((set) => set.plannedReps !== null && set.plannedReps >= min && set.plannedReps <= max),
            `repeticiones fuera de ${min}-${max}`,
        )
    }
    check(
        'fit',
        'complete_targets',
        sets.every((set) => set.plannedReps !== null && (set.rpe !== null || set.rir !== null)),
        'hay series sin repeticiones o sin RPE/RIR',
    )
    if (expected.technique === 'required') {
        check(
            'fit',
            'missing_technique',
            sets.some((set) => set.technique),
            'falta la técnica pedida',
        )
    }
    if (sets.some((set) => set.technique)) {
        check(
            'fit',
            'technique_placement',
            sets.slice(0, -1).every((set) => !set.technique),
            'la alta intensidad no está solo en la última serie',
        )
    }
    if (exercise.sets.length > 0) {
        const respected = exercise.sets.every((plan, index) => {
            const set = sets[index]
            if (!set) return false
            if (plan.plannedReps !== null && plan.plannedReps !== set.plannedReps) return false
            if (plan.rpe === null && plan.rir === null) return true

            return reserve(plan) === reserve(set) && (set.rpe !== null || set.rir !== null)
        })
        check('fit', 'keeps_scheme', respected, 'cambia repeticiones o RPE/RIR que ya estaban planificados')
    }

    // ── Progression ─────────────────────────────────────────────────────
    if (expected.topKg?.min !== undefined) {
        const min = expected.topKg.min
        check(
            'progression',
            'too_light',
            topKg !== null && topKg >= min,
            topKg === null ? 'sin peso, y había historial' : `${topKg} kg, lo razonable era desde ${min}`,
        )
    }
    if (weights.length > 0) {
        check(
            'progression',
            'loadable_weights',
            weights.every((kg) => Number.isInteger(kg / SMALLEST_STEP_KG)),
            'pesos que no se pueden montar',
        )
    }
    if (topKg !== null && topKg > 0) {
        check(
            'progression',
            'pointless_sets',
            weights.every((kg) => kg >= topKg * MIN_EFFORT),
            'series tan ligeras que no entrenan ese ejercicio',
        )
    }

    return checks
}

function scoreAdditions({ added: expected, strength = [] }: SessionCase, added: readonly ParsedAddition[]): Check[] {
    const names = added.map(({ exercise }) => exercise.slug).join(', ') || 'nada'
    const { min, max } = expected?.count ?? { min: 0, max: 0 }
    const counted = added.length >= min && added.length <= max
    const check = (rule: string, ok: boolean, detail: string): Check => ({
        dimension: 'fit',
        rule,
        ok,
        detail: ok ? null : detail,
    })
    const checks = [check('added_count', counted, `añade ${names}; se esperaban ${min}-${max}`)]
    if (!expected) return checks

    // With a mark on record the app fills the load in; with none, any weight is made up.
    const known = new Set(strength.map(({ slug }) => slug))
    const invented = added.filter(
        ({ exercise, sets }) => !known.has(exercise.slug) && sets.some((set) => (set.plannedWeightKg ?? 0) > 0),
    )

    return [
        ...checks,
        check(
            'added_fit',
            added.every(({ exercise }) => expected.fits(exercise)),
            `añade ${names}`,
        ),
        check('invented_load', invented.length === 0, 'pone kilos a un ejercicio sin historial'),
    ]
}

/**
 * Scores a session plan by rules a coach would not argue with. It catches bad
 * plans; it cannot tell a good one from a great one — that takes people.
 */
export function scoreSessionPlan(
    testCase: SessionCase,
    sets: readonly PlanDraftSet[],
    added: readonly ParsedAddition[] = [],
): PlanScore {
    const checks = testCase.context.exercises.flatMap((exercise) =>
        scoreExercise(
            exercise,
            sets.filter((set) => set.entryId === exercise.entryId).sort((a, b) => a.order - b.order),
            testCase,
        ),
    )
    if (testCase.extraInfo !== null) checks.push(...scoreAdditions(testCase, added))
    if (testCase.maxTotalSets !== undefined) {
        const ok = sets.length <= testCase.maxTotalSets
        checks.push({
            dimension: 'fit',
            rule: 'session_length',
            ok,
            detail: ok ? null : `${sets.length} series en total, máximo ${testCase.maxTotalSets}`,
        })
    }

    return totalUp(checks)
}
