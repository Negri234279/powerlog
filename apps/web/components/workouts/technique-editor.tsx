'use client'

import { useTranslations } from 'next-intl'
import { type ReactNode, useState } from 'react'

import { cn } from '@/lib/cn'
import type { Units } from '@/lib/units'
import {
    changeKind,
    emptySegment,
    hasRest,
    MAX_SEGMENTS,
    newTechnique,
    type SegmentDraft,
    segmentErrorKey,
    type SegmentField,
    segmentFieldKey,
    type TechniqueDraft,
    type TechniqueKind,
    TECHNIQUES,
} from '@/lib/workouts/set-technique'
import { newKey } from '@/lib/workouts/draft-key'
import { Close, Plus } from '@/components/ui/icons'
import { TrackedButton } from '@/components/ui/tracked'

const cellClass =
    'w-full rounded-xl bg-bg/60 px-2.5 py-2 text-sm text-text ring-1 ring-hairline outline-none transition-colors duration-300 placeholder:text-text-faint focus:ring-ember/50'

/** Which half of each segment is edited: its targets, what was done, or both. */
type Mode = 'planned' | 'performed' | 'both'

/**
 * Picks the high-intensity technique of a set and its extra segments. Shared by
 * everything that writes a set, so a dropset is typed the same way everywhere.
 */
export function TechniqueEditor({
    value,
    onChange,
    units,
    mode,
    errors,
    analyticsId,
    planned = false,
}: {
    value: TechniqueDraft | null
    onChange: (value: TechniqueDraft | null) => void
    units: Units
    mode: Mode
    /** Problems found on save; a field also reports its own once left. */
    errors: Record<string, string>
    analyticsId: string
    /** Marking done a set that came with a technique: what was planned stays. */
    planned?: boolean
}) {
    const t = useTranslations('workouts')
    const [plannedCount] = useState(planned ? (value?.segments.length ?? 0) : 0)

    function patch(key: string, change: Partial<SegmentDraft>) {
        if (!value) return
        onChange({ ...value, segments: value.segments.map((s) => (s.key === key ? { ...s, ...change } : s)) })
    }

    function addSegment() {
        if (!value) return
        const last = value.segments[value.segments.length - 1]
        onChange({
            ...value,
            segments: [...value.segments, last ? { ...last, key: newKey() } : emptySegment(value.kind)],
        })
    }

    function pick(kind: string) {
        if (kind === 'none') onChange(null)
        else onChange(value ? changeKind(value, kind as TechniqueKind) : newTechnique(kind as TechniqueKind))
    }

    return (
        <div className="min-w-0 space-y-2.5">
            {planned && value ? (
                <span className="block text-sm text-text">{t(`technique.${value.kind}`)}</span>
            ) : (
                <select
                    value={value?.kind ?? 'none'}
                    onChange={(e) => pick(e.target.value)}
                    aria-label={t('techniqueLabel')}
                    className={cn(cellClass, 'max-w-52 appearance-none')}
                >
                    <option value="none">{t('techniqueNone')}</option>
                    {TECHNIQUES.map((kind) => (
                        <option key={kind} value={kind}>
                            {t(`technique.${kind}`)}
                        </option>
                    ))}
                </select>
            )}

            {value ? (
                <>
                    <p className="text-xs text-text-faint">{t(`techniqueHint.${value.kind}`)}</p>
                    {value.segments.map((segment, i) => (
                        <Segment
                            key={segment.key}
                            segment={segment}
                            index={i + 1}
                            units={units}
                            mode={mode}
                            rest={hasRest(value.kind)}
                            errors={errors}
                            onPatch={(change) => patch(segment.key, change)}
                            onRemove={
                                i < plannedCount
                                    ? undefined
                                    : () =>
                                          onChange({
                                              ...value,
                                              segments: value.segments.filter((s) => s.key !== segment.key),
                                          })
                            }
                            analyticsId={analyticsId}
                        />
                    ))}
                    {value.segments.length < MAX_SEGMENTS ? (
                        <TrackedButton
                            analyticsId={`${analyticsId}-add-segment`}
                            type="button"
                            onClick={addSegment}
                            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs text-text-dim ring-1 ring-hairline transition-colors duration-300 hover:bg-white/[0.04] hover:text-text"
                        >
                            <Plus className="size-3" /> {t('addSegment')}
                        </TrackedButton>
                    ) : null}
                </>
            ) : null}
        </div>
    )
}

function Segment({
    segment,
    index,
    units,
    mode,
    rest,
    errors,
    onPatch,
    onRemove,
    analyticsId,
}: {
    segment: SegmentDraft
    index: number
    units: Units
    mode: Mode
    rest: boolean
    errors: Record<string, string>
    onPatch: (change: Partial<SegmentDraft>) => void
    onRemove?: () => void
    analyticsId: string
}) {
    const t = useTranslations('workouts')
    const cell = (field: SegmentField, label: string, placeholder: string) => (
        <SegmentCell
            segment={segment}
            field={field}
            label={label}
            placeholder={placeholder}
            units={units}
            flagged={segmentFieldKey(segment, field) in errors}
            onChange={(text) => onPatch({ [field]: text })}
        />
    )
    // Just the unit: with the pause there are three cells to a phone's width.
    const weight = units

    return (
        <div
            role="group"
            aria-label={t('segment', { index })}
            className="grid grid-cols-[1.25rem_1fr_2rem] items-start gap-2 border-l-2 border-amber/30 pl-2"
        >
            <span className="pt-6 font-mono text-xs text-text-faint">+{index}</span>
            <div className="min-w-0 space-y-2">
                {mode === 'planned' ? null : (
                    <Cells caption={mode === 'both' ? t('doneSection') : undefined}>
                        {cell('weight', weight, t('sameWeight'))}
                        {cell('reps', t('reps'), '0')}
                    </Cells>
                )}
                {mode === 'performed' ? null : (
                    <Cells caption={mode === 'both' ? t('plannedSection') : undefined}>
                        {cell('plannedWeight', weight, t('sameWeight'))}
                        {cell('plannedReps', t('reps'), t('rangePlaceholder'))}
                        {rest ? cell('rest', t('restLabel'), '0') : null}
                    </Cells>
                )}
            </div>
            {onRemove ? (
                <TrackedButton
                    analyticsId={`${analyticsId}-remove-segment`}
                    type="button"
                    onClick={onRemove}
                    aria-label={t('removeSegment', { index })}
                    className="mt-4 grid size-8 place-items-center rounded-full text-text-faint transition-colors duration-300 hover:bg-ember/10 hover:text-ember"
                >
                    <Close className="size-3.5" />
                </TrackedButton>
            ) : null}
        </div>
    )
}

function Cells({ caption, children }: { caption?: string; children: ReactNode }) {
    return (
        <div>
            {caption ? <span className="mb-1 block text-xs text-text-dim">{caption}</span> : null}
            <div className="grid max-w-sm auto-cols-fr grid-flow-col items-start gap-2">{children}</div>
        </div>
    )
}

function SegmentCell({
    segment,
    field,
    label,
    placeholder,
    units,
    flagged,
    onChange,
}: {
    segment: SegmentDraft
    field: SegmentField
    label: string
    placeholder: string
    units: Units
    flagged: boolean
    onChange: (text: string) => void
}) {
    const t = useTranslations('workouts')
    const [touched, setTouched] = useState(false)
    const problem = touched || flagged ? segmentErrorKey(segment, field, units) : null

    return (
        <label className="block min-w-0 space-y-1">
            <span className="block truncate font-mono text-[10px] uppercase tracking-widest text-text-faint">
                {label}
            </span>
            {/* Text for every cell: targets may be ranges, and a comma is a decimal here. */}
            <input
                type="text"
                inputMode={field === 'weight' || field === 'plannedWeight' ? 'decimal' : 'numeric'}
                value={segment[field]}
                onChange={(e) => onChange(e.target.value)}
                // Not when leaving for a button: the message would push it from under the
                // pointer mid-click. Saving reports the field anyway.
                onBlur={(e) => {
                    if (!(e.relatedTarget instanceof HTMLButtonElement)) setTouched(true)
                }}
                aria-label={
                    field === 'weight' || field === 'plannedWeight'
                        ? t('weightLabel', { units })
                        : field === 'rest'
                          ? t('restSeconds')
                          : undefined
                }
                aria-invalid={problem ? true : undefined}
                placeholder={placeholder}
                className={cn(cellClass, problem && 'ring-ember/60 focus:ring-ember/70')}
            />
            {problem ? <span className="block text-[10px] leading-tight text-ember">{t(problem)}</span> : null}
        </label>
    )
}
