import type { DraftMesocycleSet } from './entities/ai-mesocycle-draft.entity'
import { roundToIncrement } from './load-calculator'

/**
 * Derives the weight of a set's extra segments from its main load. Run every time
 * that load is computed or progressed, so a dropset keeps its proportions.
 */
export function withSegmentLoads(set: DraftMesocycleSet, equipment: string): DraftMesocycleSet {
    if (!set.technique) return set

    const main = set.plannedWeightKg

    return {
        ...set,
        technique: {
            ...set.technique,
            segments: set.technique.segments.map((segment) => ({
                ...segment,
                plannedWeightKg:
                    main === null || segment.loadPct === null
                        ? null
                        : roundToIncrement((main * segment.loadPct) / 100, equipment),
            })),
        },
    }
}
