'use client'

import { useTranslations } from 'next-intl'
import { useState } from 'react'

import { track } from '@/lib/analytics/events'
import { cn } from '@/lib/cn'
import { type ExerciseEntryData, useLogSet, useRemoveExerciseEntry } from '@/lib/graphql/hooks/use-workouts'
import { useErrorMessage } from '@/lib/graphql/use-error-message'
import type { Units } from '@/lib/units'
import { techniqueInput } from '@/lib/workouts/set-technique'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { ChevronDown, Plus } from '@/components/ui/icons'
import { TrackedButton } from '@/components/ui/tracked'
import { ExerciseHistory } from './exercise-history'
import { SetForm, type SetValues } from './set-form'
import { SetRow } from './set-row'
import { entryProgress } from './session-progress'

/** Box of the "remove" button, shared with the placeholder that reserves its room. */
const REMOVE_BUTTON = 'shrink-0 rounded-full px-3 py-1 font-sans text-xs tracking-normal'

/** "1/3" sets done; nothing while the exercise has no sets. */
function ProgressCounter({ progress, className }: { progress: ReturnType<typeof entryProgress>; className?: string }) {
    if (progress.total === 0) return null

    return (
        <span
            className={cn(
                'shrink-0 rounded-full px-2 py-0.5 font-mono text-[10px] leading-normal tracking-normal tabular-nums',
                progress.done ? 'bg-pr/10 text-pr' : 'bg-amber/10 text-amber',
                className,
            )}
        >
            {progress.completed}/{progress.total}
        </span>
    )
}

/** One exercise in a session: its set list + an inline add-set form, plus the
 *  control to remove the whole exercise. The card's ring tracks whether every
 *  set in it has been marked done. */
export function ExerciseEntry({
    sessionId,
    entry,
    exerciseName,
    units,
    athleteId,
    locked,
}: {
    sessionId: string
    entry: ExerciseEntryData
    exerciseName: string
    units: Units
    /** Set only when a coach is editing an athlete's session — the previous marks
     *  shown must then be the athlete's, not the coach's. */
    athleteId?: string
    /** Completed session in read-only mode: hide the add-set and remove controls. */
    locked: boolean
}) {
    const t = useTranslations('workouts')
    const errorMessage = useErrorMessage()
    const log = useLogSet()
    const removeEntry = useRemoveExerciseEntry()
    const [collapsed, setCollapsed] = useState(false)
    const [adding, setAdding] = useState(false)
    // The remove dialog's state travels together: the error only exists while the
    // dialog is up, and both reset the moment it closes.
    const [removal, setRemoval] = useState<{ confirming: boolean; error: string | null }>({
        confirming: false,
        error: null,
    })
    const progress = entryProgress(entry)

    // Removing the exercise takes its sets down with it (the API cascades), so the
    // dialog says how many are about to go — that count is the actual stake.
    async function onRemoveEntry() {
        setRemoval({ confirming: true, error: null })
        try {
            await removeEntry.mutateAsync({ sessionId, entryId: entry.id })
            setRemoval({ confirming: false, error: null })
        } catch (error) {
            setRemoval({ confirming: true, error: errorMessage(error) })
        }
    }

    // A new set is always pending — `logSet` has no outcome to send: you mark it
    // done once you've done it.
    function onAddSet(values: SetValues) {
        log.mutate(
            {
                sessionId,
                entryId: entry.id,
                plannedWeight: values.plannedWeight,
                plannedReps: values.plannedReps,
                plannedRpe: values.plannedRpe,
                plannedRir: values.plannedRir,
                weight: values.weight,
                reps: values.reps,
                rpe: values.rpe,
                rir: values.rir,
                technique: techniqueInput(values.technique),
                unit: units,
            },
            {
                onSuccess: () => {
                    track('set_logged', {})
                    setAdding(false)
                },
            },
        )
    }

    return (
        <div
            className={cn(
                'rounded-2xl bg-shell p-1.5 ring-1 transition-colors duration-500',
                progress.done ? 'ring-pr/40' : progress.total > 0 ? 'ring-amber/40' : 'ring-hairline',
            )}
        >
            <div className="inset-hi rounded-[calc(1rem-0.25rem)] bg-surface p-5">
                <div className="relative">
                    {/* The whole title is the toggle: a long session is mostly
                        scrolling, and the counter stays readable while collapsed.
                        On a phone the counter and "remove" float in the top-right
                        corner and the name wraps around them: the first line takes
                        what is left, the following ones the full width. */}
                    <TrackedButton
                        analyticsId="exercise-entry-toggle"
                        type="button"
                        aria-expanded={!collapsed}
                        aria-label={
                            progress.total > 0
                                ? `${exerciseName} ${progress.completed}/${progress.total}`
                                : exerciseName
                        }
                        onClick={() => setCollapsed((value) => !value)}
                        className="block w-full text-left font-display text-h3 tracking-tight"
                    >
                        <span className="float-right ml-2 flex h-[1lh] items-center gap-1">
                            <ProgressCounter progress={progress} className="sm:hidden" />
                            {/* Holds the place of the real button, which cannot be nested in here. */}
                            {locked ? null : (
                                <span aria-hidden className={cn(REMOVE_BUTTON, 'invisible')}>
                                    {t('entryRemove')}
                                </span>
                            )}
                        </span>
                        <ChevronDown
                            className={cn(
                                'mr-2.5 inline-block size-4 align-[-0.05em] text-text-faint transition-transform duration-300',
                                collapsed && '-rotate-90',
                            )}
                        />
                        <h2 className="inline break-words">{exerciseName}</h2>
                        <ProgressCounter
                            progress={progress}
                            className="relative -top-px ml-2.5 hidden align-middle sm:inline-block"
                        />
                    </TrackedButton>
                    {locked ? null : (
                        <TrackedButton
                            analyticsId="exercise-entry-remove-open"
                            type="button"
                            onClick={() => setRemoval({ confirming: true, error: null })}
                            className={cn(
                                REMOVE_BUTTON,
                                'absolute right-0 top-0 text-text-dim transition-colors duration-300 hover:bg-white/[0.04] hover:text-ember',
                            )}
                        >
                            {t('entryRemove')}
                        </TrackedButton>
                    )}
                </div>

                {collapsed ? null : (
                    <>
                        {entry.notes ? <p className="mt-1 text-sm text-text-dim">{entry.notes}</p> : null}

                        {entry.sets.length > 0 ? (
                            <ul className="mt-3 divide-y divide-hairline">
                                {entry.sets.map((set, i) => (
                                    <SetRow
                                        key={set.id}
                                        sessionId={sessionId}
                                        entryId={entry.id}
                                        set={set}
                                        index={i}
                                        units={units}
                                        locked={locked}
                                    />
                                ))}
                            </ul>
                        ) : (
                            <p className="mt-3 text-sm text-text-faint">{t('noSetsYet')}</p>
                        )}

                        {locked ? null : (
                            <div className="mt-4">
                                {adding ? (
                                    <SetForm
                                        analyticsId="set-log"
                                        units={units}
                                        submitLabel={log.isPending ? t('adding') : t('addSet')}
                                        pending={log.isPending}
                                        onSubmit={onAddSet}
                                        onCancel={() => setAdding(false)}
                                    />
                                ) : (
                                    <TrackedButton
                                        analyticsId="set-add-open"
                                        type="button"
                                        onClick={() => setAdding(true)}
                                        className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm text-text-dim ring-1 ring-hairline transition-colors duration-300 hover:bg-white/[0.04] hover:text-text"
                                    >
                                        <Plus className="size-4" /> {t('addSet')}
                                    </TrackedButton>
                                )}
                            </div>
                        )}

                        <ExerciseHistory
                            exerciseId={entry.exerciseId}
                            sessionId={sessionId}
                            units={units}
                            athleteId={athleteId}
                        />
                    </>
                )}

                {/* Outside the collapse: a dialog the user opened must not vanish
                    because the card it lives in got folded. */}
                <ConfirmModal
                    analyticsId="exercise-entry-remove"
                    open={removal.confirming}
                    onClose={() => setRemoval({ confirming: false, error: null })}
                    onConfirm={onRemoveEntry}
                    title={t('entryRemoveTitle', { name: exerciseName })}
                    description={t('entryRemoveBody', { sets: entry.sets.length })}
                    confirmLabel={t('entryRemove')}
                    cancelLabel={t('cancel')}
                    destructive
                    pending={removeEntry.isPending}
                    error={removal.error}
                />
            </div>
        </div>
    )
}
