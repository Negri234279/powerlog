import { InvalidSetTechniqueError } from '../errors/workouts.errors'
import { MAX_SEGMENT_REST_SECONDS, MAX_SEGMENTS, type SetTechniqueKind } from '../../../../shared/set-technique'
import type { RepsRangeVO } from './reps-range.vo'
import type { RepsVO } from './reps.vo'
import type { WeightRangeVO } from './weight-range.vo'
import type { WeightVO } from './weight.vo'

/**
 * One stretch of work after the main one: a drop, a mini-set, a cluster block.
 * A null weight, planned or performed, means "same as the main one".
 */
export interface SetSegment {
    plannedWeight: WeightRangeVO | null
    plannedReps: RepsRangeVO | null
    /** Pause before this segment; null when there is none to speak of. */
    restSeconds: number | null
    weight: WeightVO | null
    reps: RepsVO | null
}

export type PerformedSegment = Pick<SetSegment, 'weight' | 'reps'>

/**
 * `SetTechniqueVO` — the high-intensity technique of a set and its segments. The
 * set itself stays the main segment, so everything that reads one weight and one
 * rep count (e1RM, history, plans) keeps meaning what it always did. No segments
 * is valid: "make it a dropset, your call how far".
 */
export class SetTechniqueVO {
    private constructor(
        readonly kind: SetTechniqueKind,
        readonly segments: readonly SetSegment[],
    ) {}

    static create(kind: SetTechniqueKind, segments: readonly SetSegment[]): SetTechniqueVO {
        const validRest = (rest: number | null) =>
            rest === null || (Number.isInteger(rest) && rest >= 0 && rest <= MAX_SEGMENT_REST_SECONDS)
        if (segments.length > MAX_SEGMENTS || !segments.every((segment) => validRest(segment.restSeconds))) {
            throw new InvalidSetTechniqueError()
        }

        return new SetTechniqueVO(kind, [...segments])
    }

    /**
     * Log what was done, segment by segment, over what was planned. Planned
     * segments never reached stay as they were, unperformed; extra ones are added.
     */
    perform(performed: readonly PerformedSegment[]): SetTechniqueVO {
        const length = Math.max(this.segments.length, performed.length)
        const segments = Array.from({ length }, (_, i): SetSegment => {
            const planned = this.segments[i]
            return {
                plannedWeight: planned?.plannedWeight ?? null,
                plannedReps: planned?.plannedReps ?? null,
                restSeconds: planned?.restSeconds ?? null,
                weight: performed[i]?.weight ?? null,
                reps: performed[i]?.reps ?? null,
            }
        })

        return SetTechniqueVO.create(this.kind, segments)
    }

    /** Reps performed in the segments, on top of the main ones. */
    get extraReps(): number {
        return this.segments.reduce((sum, segment) => sum + (segment.reps?.value ?? 0), 0)
    }

    /** Kilos moved in the segments, on top of the main weight × reps. */
    extraVolumeKg(mainWeight: WeightVO | null): number {
        return this.segments.reduce((sum, segment) => {
            const weight = segment.weight ?? mainWeight
            return sum + (weight?.value ?? 0) * (segment.reps?.value ?? 0)
        }, 0)
    }
}
