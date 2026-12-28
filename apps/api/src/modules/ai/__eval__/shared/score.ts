/** In order of importance, which is also what the weights say. */
export const DIMENSION_WEIGHTS = { safety: 0.5, fit: 0.3, progression: 0.2 } as const
export type Dimension = keyof typeof DIMENSION_WEIGHTS

export interface Check {
    dimension: Dimension
    rule: string
    ok: boolean
    /** What went wrong, for the report. Null when it passed. */
    detail: string | null
}

export interface PlanScore {
    /** 0–1, weighted over the dimensions that had anything to check. */
    total: number
    byDimension: Partial<Record<Dimension, number>>
    checks: Check[]
}

export function totalUp(checks: Check[]): PlanScore {
    const byDimension: Partial<Record<Dimension, number>> = {}
    let weighted = 0
    let weight = 0
    for (const dimension of Object.keys(DIMENSION_WEIGHTS) as Dimension[]) {
        const own = checks.filter((check) => check.dimension === dimension)
        if (own.length === 0) continue
        const share = own.filter((check) => check.ok).length / own.length
        byDimension[dimension] = share
        weighted += share * DIMENSION_WEIGHTS[dimension]
        weight += DIMENSION_WEIGHTS[dimension]
    }

    return { total: weight === 0 ? 0 : weighted / weight, byDimension, checks }
}
