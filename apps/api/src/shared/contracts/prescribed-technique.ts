import type { SetTechniqueKind } from '../set-technique'

/** A drop, mini-set or block after the main one, as the model prescribes it. */
export interface PrescribedSegment {
    /** Kilos; null = same as the main set. */
    plannedWeightKg: number | null
    plannedReps: number | null
    /** Pause before the segment, in seconds; null when there is none. */
    restSeconds: number | null
}

/** The high-intensity technique of a prescribed set, which is its main segment. */
export interface PrescribedTechnique<S extends PrescribedSegment = PrescribedSegment> {
    kind: SetTechniqueKind
    segments: S[]
}
