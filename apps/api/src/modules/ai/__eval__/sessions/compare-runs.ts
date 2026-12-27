import type { PlanDraftSet } from '../../domain/entities/ai-plan-draft.entity'
import type { PlanScore } from './score-session-plan'

/** One answer to one case. */
export interface RunResult {
    caseName: string
    /** Null when no usable plan came back; that scores 0. */
    plan: { rationale: string; sets: PlanDraftSet[] } | null
    score: PlanScore | null
    /** Why the model's answers were refused: the first one, and any after the retry. */
    rejections: string[]
    /** A provider failure says nothing about the plan, so it is left out of the scores. */
    providerError: string | null
    costUsd: number | null
    seconds: number
}

export interface EvalRun {
    label: string
    model: string
    createdAt: string
    results: RunResult[]
}

export type Verdict = 'better' | 'worse' | 'tie'

export interface CaseComparison {
    caseName: string
    a: number
    b: number
    delta: number
    verdict: Verdict
}

export interface Comparison {
    cases: CaseComparison[]
    a: number
    b: number
    delta: number
    /** Twice the standard error of the per-case differences: smaller than this is noise. */
    margin: number
    verdict: Verdict
}

export const mean = (values: readonly number[]) =>
    values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length

function deviation(values: readonly number[]): number {
    if (values.length < 2) return 0
    const average = mean(values)

    return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1))
}

const EPSILON = 1e-9
const verdictFor = (delta: number, margin: number): Verdict =>
    Math.abs(delta) <= margin + EPSILON ? 'tie' : delta > 0 ? 'better' : 'worse'

export function scoresFor(run: EvalRun, caseName: string): number[] {
    return run.results
        .filter((result) => result.caseName === caseName && result.providerError === null)
        .map((result) => result.score?.total ?? 0)
}

/**
 * How much the heaviest weight of an exercise moves between runs of the same
 * case, as a share of its average: the same athlete on the same day should not
 * get 20 kg once and 40 kg the next time. Null when nothing ran twice.
 */
export function loadSpread(run: EvalRun): number | null {
    const tops = new Map<string, number[]>()
    for (const { caseName, plan } of run.results) {
        const own = new Map<string, number>()
        for (const { entryId, plannedWeightKg } of plan?.sets ?? []) {
            if (plannedWeightKg) own.set(entryId, Math.max(own.get(entryId) ?? 0, plannedWeightKg))
        }
        for (const [entryId, top] of own) {
            const key = `${caseName} ${entryId}`
            tops.set(key, [...(tops.get(key) ?? []), top])
        }
    }
    const spreads = [...tops.values()]
        .filter((values) => values.length > 1)
        .map((values) => (Math.max(...values) - Math.min(...values)) / mean(values))

    return spreads.length === 0 ? null : mean(spreads)
}

/**
 * Compares B against A over the cases both of them ran. The same model answers
 * the same case differently every time, so a difference only counts when it is
 * larger than that spread.
 */
export function compareRuns(a: EvalRun, b: EvalRun): Comparison {
    const names = [...new Set(a.results.map((result) => result.caseName))].filter(
        (name) => scoresFor(a, name).length > 0 && scoresFor(b, name).length > 0,
    )
    const cases = names.map((caseName): CaseComparison => {
        const scoresA = scoresFor(a, caseName)
        const scoresB = scoresFor(b, caseName)
        const delta = mean(scoresB) - mean(scoresA)

        return {
            caseName,
            a: mean(scoresA),
            b: mean(scoresB),
            delta,
            verdict: verdictFor(delta, Math.max(deviation(scoresA), deviation(scoresB))),
        }
    })

    const deltas = cases.map((entry) => entry.delta)
    const delta = mean(deltas)
    const margin = cases.length < 2 ? Infinity : (2 * deviation(deltas)) / Math.sqrt(deltas.length)

    return {
        cases,
        a: mean(cases.map((entry) => entry.a)),
        b: mean(cases.map((entry) => entry.b)),
        delta,
        margin,
        verdict: verdictFor(delta, margin),
    }
}
