import type { ExerciseHistoryContext } from '../../../shared/contracts/session-plan-context'
import type { AthleteStrength } from '../../../shared/contracts/mesocycle-design-context'
import { estimateMax } from './load-calculator'

const DAY_MS = 86_400_000
/** A set this far above every other one is a typing mistake, not a record. */
const TYPO_FACTOR = 1.5
/** Fewer sessions than this are not a trend. */
const MIN_TREND_SESSIONS = 3
/** Asking for this much more than the best recent session is a mistake, not ambition. */
const LEAP_FACTOR = 1.15
const ONE_PLATE_KG = 2.5

export interface StrengthTrend {
    changePercent: number
    overDays: number
}

interface Intensity {
    rpe: number | null
    rir: number | null
}

/** Strength fades with time off, so an old mark is read as less than it was. */
const LAYOFFS = [
    { afterDays: 84, keeps: 0.8 },
    { afterDays: 28, keeps: 0.9 },
]

const daysBetween = (from: Date, to: Date) => Math.max(0, Math.round((to.getTime() - from.getTime()) / DAY_MS))

/**
 * The estimated 1RM of each past session, newest first, and the yardstick used.
 *
 * Reserve counts only when every set noted it: comparing a set logged at RPE 8
 * with one logged without RPE would invent a change that never happened.
 */
function sessionMaxes(history: readonly ExerciseHistoryContext[]) {
    const everySet = history.flatMap((session) => session.sets)
    const intensityKnown = everySet.every((set) => set.rpe !== null || set.rir !== null)
    const maxOf = (set: { weightKg: number; reps: number } & Intensity) =>
        estimateMax(set.weightKg, set.reps, intensityKnown ? set : { rpe: null, rir: 0 })
    // Against the second best rather than the average: warm-up sets drag an average
    // down until the real top set looks like the mistake.
    const [best = 0, second = best] = everySet.map(maxOf).sort((a, b) => b - a)
    const ceiling = second > 0 ? second * TYPO_FACTOR : best

    const sessions = history
        .map(({ performedAt, sets }) => ({
            performedAt,
            e1rmKg: Math.max(0, ...sets.map(maxOf).filter((max) => max <= ceiling)),
        }))
        .filter((session) => session.e1rmKg > 0)
        .sort((a, b) => b.performedAt.getTime() - a.performedAt.getTime())

    return { sessions, maxOf }
}

export function daysSinceLast(history: readonly ExerciseHistoryContext[], today: Date): number | null {
    if (history.length === 0) return null

    return Math.min(...history.map((session) => daysBetween(session.performedAt, today)))
}

/**
 * How the athlete's strength has moved over the sessions given. The best of the
 * last two stands for "now", so one light day (a deload, a bad night) does not
 * read as getting weaker.
 */
export function strengthTrend(history: readonly ExerciseHistoryContext[]): StrengthTrend | null {
    const { sessions } = sessionMaxes(history)
    const [latest, previous] = sessions
    const oldest = sessions.at(-1)
    if (!latest || !previous || !oldest || sessions.length < MIN_TREND_SESSIONS) return null
    const now = Math.max(latest.e1rmKg, previous.e1rmKg)

    return {
        changePercent: Math.round((now / oldest.e1rmKg - 1) * 1000) / 10,
        overDays: daysBetween(oldest.performedAt, latest.performedAt),
    }
}

/**
 * Whether a prescribed set asks for far more than the athlete has shown lately.
 * One plate is always allowed: on a light lift it is a large percentage and still
 * the smallest step there is.
 */
export function isLoadLeap(
    history: readonly ExerciseHistoryContext[],
    set: { weightKg: number; reps: number } & Intensity,
): boolean {
    const { sessions, maxOf } = sessionMaxes(history)
    if (sessions.length === 0) return false
    const best = Math.max(...sessions.map((session) => session.e1rmKg))

    return (
        maxOf(set) > best * LEAP_FACTOR && maxOf({ ...set, weightKg: Math.max(0, set.weightKg - ONE_PLATE_KG) }) > best
    )
}

/** What a lift's estimated 1RM is worth today, after however long without training it. */
export function strengthToday(lift: AthleteStrength, today: Date): AthleteStrength {
    const days = daysBetween(lift.lastTrainedAt, today)
    const keeps = LAYOFFS.find((layoff) => days > layoff.afterDays)?.keeps ?? 1

    return { ...lift, e1rmKg: Math.round(lift.e1rmKg * keeps * 10) / 10 }
}
