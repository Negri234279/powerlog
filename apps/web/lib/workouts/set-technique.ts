// High-intensity techniques (dropset, rest-pause…): a set stays what it was, its
// main segment, and gains extra segments after it. This is the editable draft of
// those segments, its validation and its short written form.

import { displayNumber, formatRange, formatWeightRange, type RangeValue, rangeMin } from '../range'
import { kgTo, type Units } from '../units'
import { newKey } from './draft-key'
import {
    type PlannedErrorCode,
    rangeErrorKey,
    scalarErrorKey,
    validatePlanned,
    validateScalar,
} from './planned-validation'

export const TECHNIQUES = ['dropset', 'rest_pause', 'myo_reps', 'cluster', 'partials', 'forced_reps'] as const
export type TechniqueKind = (typeof TECHNIQUES)[number]

/** Both mirror the API's limits. */
export const MAX_SEGMENTS = 10
const MAX_REST_SECONDS = 600

/** Techniques defined by the pause between segments, with the usual one. */
const DEFAULT_REST: Partial<Record<TechniqueKind, string>> = { rest_pause: '15', myo_reps: '10', cluster: '20' }

export function hasRest(kind: TechniqueKind): boolean {
    return DEFAULT_REST[kind] !== undefined
}

/** A technique as the API returns it; `kind` travels as a plain string. */
export interface TechniqueData {
    kind: string
    segments: {
        plannedWeightKg: RangeValue | null
        plannedReps: RangeValue | null
        restSeconds: number | null
        weightKg: number | null
        reps: number | null
    }[]
}

/** A technique the AI proposes: single numbers. `loadPct` is the share of the main
 *  load, all there is to go by when the athlete has no history on the lift. */
export interface ProposedTechnique {
    kind: string
    segments: {
        plannedWeightKg: number | null
        loadPct: number | null
        plannedReps: number | null
        restSeconds: number | null
    }[]
}

/** A proposal as any other planned technique, ready to show or to edit. */
export function techniqueFromAi(proposed: ProposedTechnique | null): TechniqueData | null {
    const single = (value: number | null) => (value === null ? null : { min: value, max: value })

    return (
        proposed && {
            kind: proposed.kind,
            segments: proposed.segments.map((segment) => ({
                plannedWeightKg: single(segment.plannedWeightKg),
                plannedReps: single(segment.plannedReps),
                restSeconds: segment.restSeconds,
                weightKg: null,
                reps: null,
            })),
        }
    )
}

/** One segment as typed. Weights in display units; blank = same as the main one. */
export interface SegmentDraft {
    key: string
    plannedWeight: string
    plannedReps: string
    rest: string
    weight: string
    reps: string
}

export interface TechniqueDraft {
    kind: TechniqueKind
    segments: SegmentDraft[]
}

export type SegmentField = Exclude<keyof SegmentDraft, 'key'>

export function emptySegment(kind: TechniqueKind): SegmentDraft {
    return { key: newKey(), plannedWeight: '', plannedReps: '', rest: DEFAULT_REST[kind] ?? '', weight: '', reps: '' }
}

export function newTechnique(kind: TechniqueKind = 'dropset'): TechniqueDraft {
    return { kind, segments: [emptySegment(kind)] }
}

/** Switch technique keeping the segments; a pause the user typed survives. */
export function changeKind(draft: TechniqueDraft, kind: TechniqueKind): TechniqueDraft {
    const usual = DEFAULT_REST[draft.kind] ?? ''

    return {
        kind,
        segments: draft.segments.map((segment) => ({
            ...segment,
            rest: hasRest(kind) && segment.rest !== usual ? segment.rest : (DEFAULT_REST[kind] ?? ''),
        })),
    }
}

export function draftOfTechnique(technique: TechniqueData | null, units: Units): TechniqueDraft | null {
    if (!technique) return null

    return {
        kind: technique.kind as TechniqueKind,
        segments: technique.segments.map((segment) => ({
            key: newKey(),
            plannedWeight: formatWeightRange(segment.plannedWeightKg, units),
            plannedReps: formatRange(segment.plannedReps),
            rest: segment.restSeconds?.toString() ?? '',
            weight: segment.weightKg === null ? '' : displayNumber(kgTo(units, segment.weightKg)),
            reps: segment.reps?.toString() ?? '',
        })),
    }
}

/** The plan alone, for repeating a set: drops what was performed, and the whole
 *  technique when it was improvised. */
export function plannedTechnique(technique: TechniqueData | null): TechniqueData | null {
    if (!technique) return null

    const segments = technique.segments
        .filter((segment) => segment.plannedWeightKg || segment.plannedReps || segment.restSeconds !== null)
        .map((segment) => ({ ...segment, weightKg: null, reps: null }))

    return segments.length === 0 && technique.segments.length > 0 ? null : { ...technique, segments }
}

/** "Mark done" starts from the plan, floor of each range, like the main segment. */
export function performedSeed(technique: TechniqueData | null, units: Units): TechniqueDraft | null {
    const draft = draftOfTechnique(technique, units)
    if (!draft || !technique) return null

    return {
        ...draft,
        segments: draft.segments.map((segment, i) => {
            const plan = technique.segments[i]!
            const weightKg = rangeMin(plan.plannedWeightKg)

            return {
                ...segment,
                weight: segment.weight || (weightKg === null ? '' : displayNumber(kgTo(units, weightKg))),
                reps: segment.reps || (rangeMin(plan.plannedReps)?.toString() ?? ''),
            }
        }),
    }
}

function textOrNull(value: string): string | null {
    return value.trim() === '' ? null : value.trim()
}

function numberOrNull(value: string): number | null {
    const text = textOrNull(value)
    return text === null ? null : Number(text.replace(',', '.'))
}

export function techniqueInput(draft: TechniqueDraft | null) {
    if (!draft) return null

    return {
        kind: draft.kind,
        segments: draft.segments.map((segment) => ({
            plannedWeight: textOrNull(segment.plannedWeight),
            plannedReps: textOrNull(segment.plannedReps),
            restSeconds: numberOrNull(segment.rest),
            weight: numberOrNull(segment.weight),
            reps: numberOrNull(segment.reps),
        })),
    }
}

export function performedTechniqueInput(draft: TechniqueDraft | null) {
    if (!draft) return undefined

    return {
        kind: draft.kind,
        // Without reps the segment was not done, whatever weight was prefilled.
        segments: draft.segments.map((segment) => {
            const reps = numberOrNull(segment.reps)
            return { weight: reps === null ? null : numberOrNull(segment.weight), reps }
        }),
    }
}

/** The message key (`workouts` namespace) for a segment's field, or null when valid. */
export function segmentErrorKey(segment: SegmentDraft, field: SegmentField, units: Units): string | null {
    const text = segment[field]
    const planned = (code: PlannedErrorCode | null, kind: 'weight' | 'reps') => code && rangeErrorKey(code, kind)
    const scalar = (code: PlannedErrorCode | null, kind: 'weight' | 'reps') => code && scalarErrorKey(code, kind)

    switch (field) {
        case 'plannedWeight':
            return planned(validatePlanned(text, 'weight', units), 'weight')
        case 'plannedReps':
            return planned(validatePlanned(text, 'reps', units), 'reps')
        case 'weight':
            return scalar(validateScalar(text, 'weight', units), 'weight')
        case 'reps':
            return scalar(validateScalar(text, 'reps', units), 'reps')
        case 'rest':
            return text.trim() === '' || (/^\d+$/.test(text.trim()) && Number(text) <= MAX_REST_SECONDS)
                ? null
                : 'errRest'
    }
}

export function segmentFieldKey(segment: SegmentDraft, field: SegmentField): string {
    return `${segment.key}.${field}`
}

const SEGMENT_FIELDS: SegmentField[] = ['plannedWeight', 'plannedReps', 'rest', 'weight', 'reps']

/** Every problem in a technique, keyed by field, as message keys. */
export function techniqueErrors(draft: TechniqueDraft | null, units: Units): Record<string, string> {
    const found: Record<string, string> = {}
    for (const segment of draft?.segments ?? []) {
        for (const field of SEGMENT_FIELDS) {
            const key = segmentErrorKey(segment, field, units)
            if (key) found[segmentFieldKey(segment, field)] = key
        }
    }

    return found
}

function mark(weight: string | null, reps: string, units: Units): string {
    return weight ? `${weight} ${units} × ${reps}` : `× ${reps}`
}

/** "80 kg × 6 → 60 kg × 8": the segments done, or '' when none was. */
export function formatPerformedSegments(technique: TechniqueData, units: Units): string {
    return technique.segments
        .filter((segment) => segment.reps !== null)
        .map((segment) =>
            mark(
                segment.weightKg === null ? null : displayNumber(kgTo(units, segment.weightKg)),
                String(segment.reps),
                units,
            ),
        )
        .join(' → ')
}

/** "80 kg × 6-8 → 60 kg × 8 · 15 s": the segments planned and their pause. */
export function formatPlannedSegments(technique: TechniqueData, units: Units): string {
    const targets = technique.segments
        .filter((segment) => segment.plannedWeightKg || segment.plannedReps)
        .map((segment) =>
            mark(
                formatWeightRange(segment.plannedWeightKg, units) || null,
                formatRange(segment.plannedReps, { empty: '—' }),
                units,
            ),
        )
        .join(' → ')
    const rests = [...new Set(technique.segments.flatMap((segment) => segment.restSeconds ?? []))]
    const pause = rests.length > 0 ? `${rests.join('/')} s` : ''

    return [targets, pause].filter(Boolean).join(' · ')
}
