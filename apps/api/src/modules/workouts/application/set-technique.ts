import type { PrescribedTechnique } from '../../../shared/contracts/prescribed-technique'
import type { SetTechniqueKind } from '../../../shared/set-technique'
import { RepsRangeVO } from '../domain/value-objects/reps-range.vo'
import { RepsVO } from '../domain/value-objects/reps.vo'
import { type PerformedSegment, SetTechniqueVO } from '../domain/value-objects/set-technique.vo'
import { WeightRangeVO } from '../domain/value-objects/weight-range.vo'
import { WeightVO, type WeightUnit } from '../domain/value-objects/weight.vo'
import { type RangeView, toRangeView } from './range-view'

/** A segment from presentation: targets in the range notation, weights in the set's unit. */
export interface SetSegmentRaw {
    plannedWeight?: string | null
    plannedReps?: string | null
    restSeconds?: number | null
    weight?: number | null
    reps?: number | null
}

export interface SetTechniqueRaw {
    kind: SetTechniqueKind
    segments: SetSegmentRaw[]
}

/** On its way out, and as stored: one JSON shape for both. Weights are kg. */
export interface SetSegmentView {
    plannedWeightKg: RangeView | null
    plannedReps: RangeView | null
    restSeconds: number | null
    weightKg: number | null
    reps: number | null
}

export interface SetTechniqueView {
    kind: SetTechniqueKind
    segments: SetSegmentView[]
}

function parsePerformed(raw: SetSegmentRaw, unit: WeightUnit): PerformedSegment {
    return {
        weight: raw.weight != null ? WeightVO.fromUnit(raw.weight, unit) : null,
        reps: raw.reps != null ? RepsVO.create(raw.reps) : null,
    }
}

export function parsePerformedSegments(segments: readonly SetSegmentRaw[], unit: WeightUnit): PerformedSegment[] {
    return segments.map((segment) => parsePerformed(segment, unit))
}

export function parseTechnique(raw: SetTechniqueRaw | null | undefined, unit: WeightUnit): SetTechniqueVO | null {
    if (!raw) return null

    return SetTechniqueVO.create(
        raw.kind,
        raw.segments.map((segment) => ({
            plannedWeight: segment.plannedWeight != null ? WeightRangeVO.parse(segment.plannedWeight, unit) : null,
            plannedReps: segment.plannedReps != null ? RepsRangeVO.parse(segment.plannedReps) : null,
            restSeconds: segment.restSeconds ?? null,
            ...parsePerformed(segment, unit),
        })),
    )
}

/** For templates and mesocycles, which only ever hold targets. */
export function parseProgrammedTechnique(
    raw: SetTechniqueRaw | null | undefined,
    unit: WeightUnit,
): SetTechniqueVO | null {
    return parseTechnique(
        raw && { ...raw, segments: raw.segments.map((segment) => ({ ...segment, weight: null, reps: null })) },
        unit,
    )
}

export function toTechniqueView(technique: SetTechniqueVO | null): SetTechniqueView | null {
    if (!technique) return null

    return {
        kind: technique.kind,
        segments: technique.segments.map((segment) => ({
            plannedWeightKg: toRangeView(segment.plannedWeight),
            plannedReps: toRangeView(segment.plannedReps),
            restSeconds: segment.restSeconds,
            weightKg: segment.weight?.value ?? null,
            reps: segment.reps?.value ?? null,
        })),
    }
}

export function fromTechniqueView(view: SetTechniqueView | null): SetTechniqueVO | null {
    if (!view) return null

    return SetTechniqueVO.create(
        view.kind,
        view.segments.map((segment) => ({
            plannedWeight:
                segment.plannedWeightKg &&
                WeightRangeVO.create(segment.plannedWeightKg.min, segment.plannedWeightKg.max),
            plannedReps: segment.plannedReps && RepsRangeVO.create(segment.plannedReps.min, segment.plannedReps.max),
            restSeconds: segment.restSeconds,
            weight: segment.weightKg !== null ? WeightVO.create(segment.weightKg) : null,
            reps: segment.reps !== null ? RepsVO.create(segment.reps) : null,
        })),
    )
}

/** A technique the AI prescribed: single numbers, like the rest of its targets. */
export function fromPrescribedTechnique(technique: PrescribedTechnique | null): SetTechniqueVO | null {
    if (!technique) return null

    return SetTechniqueVO.create(
        technique.kind,
        technique.segments.map((segment) => ({
            plannedWeight: segment.plannedWeightKg === null ? null : WeightRangeVO.create(segment.plannedWeightKg),
            plannedReps: segment.plannedReps === null ? null : RepsRangeVO.create(segment.plannedReps),
            restSeconds: segment.restSeconds,
            weight: null,
            reps: null,
        })),
    )
}
