'use client'

import { useLocale, useTranslations } from 'next-intl'
import { useState } from 'react'

import { useAthleteExerciseSessionHistory } from '@/lib/graphql/hooks/use-athlete'
import { type ExerciseSessionHistorySet, useExerciseSessionHistory } from '@/lib/graphql/hooks/use-workouts'
import { formatRange, formatWeightRange, formatWork } from '@/lib/range'
import { kgTo, type Units } from '@/lib/units'
import { formatPerformedSegments } from '@/lib/workouts/set-technique'
import { ChevronDown } from '@/components/ui/icons'
import { TrackedButton } from '@/components/ui/tracked'
import { SetNote } from './set-note'
import { TechniqueBadge } from './technique-badge'

const DATE_FMT: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }

/** Compact weight in the user's units, trailing zeros trimmed: 102.5 → "102.5kg". */
function compactWeight(kg: number, units: Units): string {
    const value = kgTo(units, kg)
    return `${Number(value.toFixed(1))}${units}`
}

/** "102.5kg × 5 @8" / "90kg × 8 · RIR 2" — reps then optional intensity. */
function formatSet(set: ExerciseSessionHistorySet, units: Units): string {
    const base = formatWork(set.weightKg, compactWeight(set.weightKg, units), String(set.reps))
    if (set.rpe !== null) return `${base} @${set.rpe}`
    if (set.rir !== null) return `${base} · RIR ${set.rir}`
    return base
}

/** Whether the set carried a programmed target (weight and/or reps). */
function hasPlanned(set: ExerciseSessionHistorySet): boolean {
    return set.plannedWeightKg !== null || set.plannedReps !== null
}

/** "100kg × 5" / "50-55kg × 5-8" from the programmed target; a missing side is "—". */
function formatPlanned(set: ExerciseSessionHistorySet, units: Units): string {
    // Nothing planned on a set done with no load: it was never going to have a weight.
    if (!set.plannedWeightKg && set.weightKg === 0 && set.plannedReps)
        return formatWork(0, '', formatRange(set.plannedReps))
    const weight = set.plannedWeightKg ? `${formatWeightRange(set.plannedWeightKg, units)}${units}` : '—'
    const reps = formatRange(set.plannedReps, { empty: '—' })
    return set.plannedReps && set.plannedWeightKg
        ? formatWork(set.plannedWeightKg, weight, reps)
        : `${weight} × ${reps}`
}

/**
 * Collapsible "previous marks" panel for one exercise inside a session. Lazily
 * fetches the latest completed sessions of this exercise (excluding the one being
 * viewed) and lists each session's performed sets, so you can see what was hit
 * last time; "show more" goes further back, a few sessions at a time. Uses the accordion transition (grid-rows 0fr↔1fr).
 *
 * The marks always belong to **whoever owns the session**: a coach programming for
 * an athlete needs the athlete's numbers, not their own. `athleteId` is set only
 * in that case, and swaps the query for the coach-scoped one (gated on the link).
 */
export function ExerciseHistory({
    exerciseId,
    sessionId,
    units,
    athleteId,
}: {
    exerciseId: string
    sessionId: string
    units: Units
    athleteId?: string
}) {
    const t = useTranslations('workouts')
    const locale = useLocale()
    const [open, setOpen] = useState(false)

    // Both hooks are declared (rules of hooks); only the relevant one is enabled.
    const own = useExerciseSessionHistory(exerciseId, sessionId, { enabled: open && athleteId === undefined })
    const theirs = useAthleteExerciseSessionHistory(athleteId ?? '', exerciseId, sessionId, {
        enabled: open && athleteId !== undefined,
    })

    const { data, isLoading, isError, hasNextPage, isFetchingNextPage, fetchNextPage } =
        athleteId === undefined ? own : theirs

    const count = data?.length ?? 0

    return (
        <div className="t-acc mt-4 border-t border-hairline pt-3" data-open={open}>
            <TrackedButton
                analyticsId="exercise-history-toggle"
                type="button"
                aria-expanded={open}
                onClick={() => setOpen((v) => !v)}
                className="flex w-full items-center gap-2 text-left font-mono text-eyebrow uppercase tracking-widest text-text-faint transition-colors duration-300 hover:text-text-dim"
            >
                <ChevronDown className="t-acc-chevron size-3.5" />
                {t('previousSessions')}
                {open && count > 0 ? (
                    <span className="text-text-dim">
                        · {count}
                        {hasNextPage ? '+' : ''}
                    </span>
                ) : null}
            </TrackedButton>

            <div className="t-acc-panel">
                <div className="t-acc-panel-inner">
                    <div className="pt-3">
                        {isLoading ? (
                            <p className="text-sm text-text-faint">{t('loading')}</p>
                        ) : isError && count === 0 ? (
                            <p className="text-sm text-text-faint">{t('historyLoadError')}</p>
                        ) : count === 0 ? (
                            <p className="text-sm text-text-faint">{t('noPrevious')}</p>
                        ) : (
                            <ul className="space-y-3">
                                {data!.map((entry) => (
                                    <li key={entry.sessionId}>
                                        <span className="font-mono text-xs uppercase tracking-wider text-text-faint">
                                            {new Date(entry.performedAt).toLocaleDateString(locale, DATE_FMT)}
                                        </span>
                                        {/* One set per line so each mark reads clearly (with its target). */}
                                        <ul className="mt-1.5 space-y-1">
                                            {entry.sets.map((set, i) => (
                                                <li
                                                    key={i}
                                                    className="flex items-baseline gap-3 font-mono text-sm tabular-nums"
                                                >
                                                    <span className="w-4 shrink-0 text-right text-xs text-text-faint">
                                                        {i + 1}
                                                    </span>
                                                    <div className="min-w-0 space-y-0.5">
                                                        <div className="flex flex-wrap items-baseline gap-x-3">
                                                            <span className="text-text-dim">
                                                                {formatSet(set, units)}
                                                            </span>
                                                            {set.technique ? (
                                                                <TechniqueBadge kind={set.technique.kind} />
                                                            ) : null}
                                                            {hasPlanned(set) ? (
                                                                <span className="text-xs text-text-faint">
                                                                    {t('planPrefix')} {formatPlanned(set, units)}
                                                                </span>
                                                            ) : null}
                                                        </div>
                                                        {set.technique &&
                                                        formatPerformedSegments(set.technique, units) ? (
                                                            <p className="text-text-dim">
                                                                → {formatPerformedSegments(set.technique, units)}
                                                            </p>
                                                        ) : null}
                                                        {set.notes ? <SetNote>{set.notes}</SetNote> : null}
                                                    </div>
                                                </li>
                                            ))}
                                        </ul>
                                    </li>
                                ))}
                            </ul>
                        )}
                        {hasNextPage ? (
                            <TrackedButton
                                analyticsId="exercise-history-more"
                                type="button"
                                onClick={() => void fetchNextPage()}
                                disabled={isFetchingNextPage}
                                className="mt-4 inline-flex w-max rounded-full px-4 py-2 text-sm text-text-dim ring-1 ring-hairline transition-colors duration-300 hover:bg-white/[0.04] hover:text-text disabled:opacity-60"
                            >
                                {isFetchingNextPage ? t('loading') : t('showMoreSessions')}
                            </TrackedButton>
                        ) : null}
                    </div>
                </div>
            </div>
        </div>
    )
}
