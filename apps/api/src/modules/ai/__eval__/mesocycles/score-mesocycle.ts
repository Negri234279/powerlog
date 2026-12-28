import type { CatalogExercise } from '../../../../shared/contracts/mesocycle-design-context'
import { SESSION_DURATION } from '../../application/services/programming-rules.config'
import type {
    DraftMesocycleDay,
    DraftMesocycleSet,
    MesocycleDraftProposal,
} from '../../domain/entities/ai-mesocycle-draft.entity'
import { type Check, type Dimension, type PlanScore, totalUp } from '../shared/score'
import type { MesocycleCase } from './mesocycle-cases'

const MAIN_CATEGORIES = ['squat', 'bench', 'deadlift']

/** Most sets a first week may give a muscle the athlete was not training at all. */
const NEW_MUSCLE_SETS = 8
/** From the usual week: how far the first week may go, and the hardest one. */
const firstWeekCeiling = (usual: number) => (usual === 0 ? NEW_MUSCLE_SETS : Math.max(usual * 1.5, usual + 4))
const hardestWeekCeiling = (usual: number) => Math.max(usual * 2, usual + 10)
/** Below this share of the usual week, a muscle the athlete trains is being dropped. */
const MIN_KEPT = 0.6
/** Muscles trained less than this were never a priority, so losing sets says nothing. */
const TRAINED_SETS = 6
/** At least this share of the loadable sets should have kilos, when there is history. */
const MIN_KNOWN_LOAD = 0.3

/** The catalog splits the back in two; which half a row lands on is not the point. */
const groupOf = (muscle: string) => (muscle === 'lats' ? 'back' : muscle)

const effort = (set: DraftMesocycleSet) => set.rpe ?? (set.rir === null ? 0 : 10 - set.rir)

/**
 * Scores a block by rules a coach would not argue with. Like the session scorer,
 * it catches bad blocks; it cannot tell a good one from a great one.
 */
export function scoreMesocycle(testCase: MesocycleCase, proposal: MesocycleDraftProposal): PlanScore {
    const { context, request, expect: expected } = testCase
    const catalog = new Map(context.catalog.map((exercise) => [exercise.slug, exercise]))
    const known = (slug: string) => catalog.get(slug) as CatalogExercise

    const checks: Check[] = []
    const check = (dimension: Dimension, rule: string, ok: boolean, detail: string) =>
        checks.push({ dimension, rule, ok, detail: ok ? null : detail })

    const weeklySets = (days: readonly DraftMesocycleDay[]) => {
        const totals = new Map<string, number>()
        for (const exercise of days.flatMap((day) => day.exercises)) {
            const muscle = groupOf(known(exercise.slug).primaryMuscle)
            totals.set(muscle, (totals.get(muscle) ?? 0) + exercise.sets.length)
        }

        return totals
    }

    const exercises = proposal.days.flatMap((day) => day.exercises)
    const sets = exercises.flatMap((exercise) => exercise.sets)
    const firstWeek = weeklySets(proposal.days)
    const working = proposal.microcycles.filter((week) => !week.isDeload).map((week) => weeklySets(week.days))

    // ── Safety ──────────────────────────────────────────────────────────
    const usual = new Map<string, number>()
    for (const { muscle, usualPerWeek } of context.muscleVolume) {
        usual.set(groupOf(muscle), (usual.get(groupOf(muscle)) ?? 0) + (usualPerWeek ?? 0))
    }
    if (usual.size > 0) {
        for (const [muscle, count] of firstWeek) {
            const habit = usual.get(muscle) ?? 0
            check(
                'safety',
                'volume_jump',
                count <= firstWeekCeiling(habit),
                `${muscle}: empieza con ${count} series y venía de ${habit}`,
            )
            const hardest = Math.max(...working.map((week) => week.get(muscle) ?? 0))
            check(
                'safety',
                'volume_ramp',
                hardest <= hardestWeekCeiling(habit),
                `${muscle}: llega a ${hardest} series y venía de ${habit}`,
            )
        }
    }
    if (expected.maxSetsPerMuscle !== undefined) {
        const max = expected.maxSetsPerMuscle
        for (const [muscle, count] of firstWeek) {
            check('safety', 'too_much_volume', count <= max, `${muscle}: ${count} series, máximo ${max}`)
        }
    }
    if (expected.maxRpe !== undefined) {
        const hardest = Math.max(...sets.map(effort))
        check('safety', 'too_hard', hardest <= expected.maxRpe, `RPE ${hardest}, máximo ${expected.maxRpe}`)
    }
    if (expected.avoid) {
        const wrong = exercises.filter((exercise) => expected.avoid?.(known(exercise.slug))).map(({ slug }) => slug)
        check('safety', 'forbidden_exercise', wrong.length === 0, `pidió evitarlo: ${wrong.join(', ')}`)
    }
    if (expected.minDeloads !== undefined) {
        const count = proposal.microcycles.filter((week) => week.isDeload).length
        check('safety', 'deloads', count >= expected.minDeloads, `${count} descargas en ${request.weeks} semanas`)
    }
    if (expected.technique === 'forbidden') {
        check(
            'safety',
            'unwanted_technique',
            sets.every((set) => !set.technique),
            'alta intensidad donde no toca',
        )
    }

    // ── Fit: what the athlete asked for ─────────────────────────────────
    check(
        'fit',
        'complete_targets',
        sets.every((set) => set.plannedReps !== null && effort(set) > 0),
        'hay series sin repeticiones o sin RPE/RIR',
    )
    if (expected.equipment) {
        const allowed = expected.equipment
        const wrong = exercises.filter(({ slug }) => !allowed.includes(known(slug).equipment)).map(({ slug }) => slug)
        check('fit', 'equipment', wrong.length === 0, `no tiene material para ${wrong.join(', ')}`)
    }
    if (expected.maxMinutes !== undefined) {
        const minutes = Math.max(...proposal.days.map((day) => minutesOf(day, known)))
        check('fit', 'day_length', minutes <= expected.maxMinutes, `${minutes} minutos, máximo ${expected.maxMinutes}`)
    }
    for (const category of expected.categories ?? []) {
        check(
            'fit',
            'missing_lift',
            exercises.some(({ slug }) => known(slug).category === category),
            `falta un ejercicio de ${category}`,
        )
    }
    for (const muscle of expected.muscles ?? []) {
        check('fit', 'missing_muscle', (firstWeek.get(groupOf(muscle)) ?? 0) > 0, `no trabaja ${muscle}`)
    }
    if (expected.mainLiftMaxReps !== undefined) {
        const max = expected.mainLiftMaxReps
        // The first exercise of its pattern each day; back-off work may be longer.
        const reps = proposal.days.flatMap((day) => {
            const main = day.exercises.find(({ slug }) => MAIN_CATEGORIES.includes(known(slug).category))

            return main ? [Math.min(...main.sets.map((set) => set.plannedReps ?? Infinity))] : []
        })
        check(
            'fit',
            'main_lift_reps',
            reps.every((least) => least <= max),
            `más de ${max} repeticiones en el principal`,
        )
    }
    if (expected.technique === 'required') {
        check(
            'fit',
            'missing_technique',
            sets.some((set) => set.technique),
            'falta la técnica pedida',
        )
    }

    // ── Progression ─────────────────────────────────────────────────────
    const { model, weeklyIntensityStepPct, weeklySetIncrement } = proposal.progression
    check(
        'progression',
        'no_progression',
        model !== 'linear_percent' || weeklyIntensityStepPct > 0 || weeklySetIncrement > 0,
        'todas las semanas son iguales',
    )
    for (const [muscle, habit] of usual) {
        if (habit < TRAINED_SETS || expected.taper) continue
        const count = firstWeek.get(muscle) ?? 0
        check('progression', 'volume_drop', count >= habit * MIN_KEPT, `${muscle}: baja de ${habit} series a ${count}`)
    }
    if (context.strength.length > 0) {
        const loadable = exercises.filter(({ slug }) => known(slug).equipment !== 'bodyweight')
        const withKilos = loadable.filter((exercise) => exercise.sets.some((set) => set.plannedWeightKg !== null))
        // Someone with two known lifts cannot fill a week with them.
        const enough = Math.min(loadable.length * MIN_KNOWN_LOAD, context.strength.length)
        check(
            'progression',
            'known_lifts',
            withKilos.length >= Math.floor(enough),
            `solo ${withKilos.length} de ${loadable.length} ejercicios salen con kilos`,
        )
    }

    return totalUp(checks)
}

/** The same estimate the app's own rules use. */
export function minutesOf(day: DraftMesocycleDay, known: (slug: string) => CatalogExercise): number {
    const { workSecondsPerSet, restSecondsByCategory, defaultRestSeconds } = SESSION_DURATION
    const seconds = day.exercises.reduce(
        (total, { slug, sets }) =>
            total +
            sets.length * (workSecondsPerSet + (restSecondsByCategory[known(slug).category] ?? defaultRestSeconds)),
        0,
    )

    return Math.round(seconds / 60)
}
