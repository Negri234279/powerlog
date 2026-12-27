'use client'

import { useTranslations } from 'next-intl'
import { type MouseEvent, type PointerEvent, useLayoutEffect, useRef, useState } from 'react'

import { cn } from '@/lib/cn'
import { type ExerciseEntryData, useReorderExerciseEntries } from '@/lib/graphql/hooks/use-workouts'
import { useErrorMessage } from '@/lib/graphql/use-error-message'
import { FormError } from '@/components/ui/form-error'
import { ChevronDown, Grip } from '@/components/ui/icons'
import { TrackedButton } from '@/components/ui/tracked'

/** Space between rows; must match the list's `gap-2`. */
const ROW_GAP = 8

const SLIDE = { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }

/** A row being dragged. The list is only reordered on drop: until then rows are
 *  shifted with transforms, because moving the pressed handle in the DOM would
 *  drop its pointer capture (and, on a phone, the touch with it). */
interface Drag {
    from: number
    to: number
    startY: number
    offset: number
    /** Row heights when the drag began; names may wrap, so they can differ. */
    heights: number[]
}

function rowsOf(list: HTMLElement | null): HTMLElement[] {
    return Array.from(list?.querySelectorAll<HTMLElement>(':scope > li') ?? [])
}

function move(ids: readonly string[], from: number, to: number): string[] {
    const next = [...ids]
    next.splice(to, 0, ...next.splice(from, 1))
    return next
}

/** Where a row dragged by `offset` would land: it passes a neighbour once it has
 *  covered half of it. */
function targetIndex({ from, heights }: Drag, offset: number): number {
    const step = Math.sign(offset)
    let to = from
    let covered = 0
    for (let next = from + step; step !== 0 && next >= 0 && next < heights.length; next += step) {
        const size = heights[next]! + ROW_GAP
        if (Math.abs(offset) < covered + size / 2) break
        covered += size
        to = next
    }
    return to
}

/** How far to shift a row to preview the drop. */
function shiftOf(index: number, drag: Drag | null): number {
    if (!drag) return 0
    if (index === drag.from) return drag.offset
    const room = drag.heights[drag.from]! + ROW_GAP
    if (index > drag.from && index <= drag.to) return -room
    if (index < drag.from && index >= drag.to) return room
    return 0
}

/**
 * The session's exercises as a compact list to reorder: drag a row by its handle,
 * or move it one place with the arrows (which also cover keyboard and screen
 * readers). Nothing is sent until saved, so cancelling is free.
 */
export function ExerciseReorder({
    sessionId,
    entries,
    nameOf,
    onClose,
}: {
    sessionId: string
    entries: ExerciseEntryData[]
    nameOf: (entry: ExerciseEntryData) => string
    onClose: () => void
}) {
    const t = useTranslations('workouts')
    const errorMessage = useErrorMessage()
    const reorder = useReorderExerciseEntries()
    const listRef = useRef<HTMLOListElement>(null)
    const [draft, setDraft] = useState(() => entries.map((entry) => entry.id))
    const [drag, setDrag] = useState<Drag | null>(null)
    const [announcement, setAnnouncement] = useState('')
    /** Where each row was on screen just before a move, and which one moved. */
    const slideFrom = useRef<{ moved: string; tops: Map<string, number> } | null>(null)

    // Slide the rows from where they were to where the new order put them. Reading
    // the on-screen position means a quick second press, or a drop, continues from
    // wherever the row is at that moment.
    useLayoutEffect(() => {
        const from = slideFrom.current
        if (!from) return
        slideFrom.current = null
        const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches

        for (const row of rowsOf(listRef.current)) {
            row.getAnimations().forEach((animation) => animation.cancel())
            const id = row.dataset['entryId'] ?? ''
            const distance = (from.tops.get(id) ?? NaN) - row.getBoundingClientRect().top
            if (still || !distance) continue
            // The moved row passes over the ones making room for it.
            const zIndex = id === from.moved ? 2 : 1
            row.animate(
                [
                    { transform: `translateY(${distance}px)`, zIndex },
                    { transform: 'none', zIndex },
                ],
                SLIDE,
            )
        }
    })

    // The session can change under us (a coach adding an exercise): drop what is
    // gone and append what is new, so the draft is always a complete order.
    const byId = new Map(entries.map((entry) => [entry.id, entry]))
    const order = [
        ...draft.filter((id) => byId.has(id)),
        ...entries.filter((entry) => !draft.includes(entry.id)).map((entry) => entry.id),
    ]
    const changed = order.some((id, i) => id !== entries[i]?.id)

    function moveTo(from: number, to: number) {
        slideFrom.current = {
            moved: order[from]!,
            tops: new Map(
                rowsOf(listRef.current).map((row) => [row.dataset['entryId'] ?? '', row.getBoundingClientRect().top]),
            ),
        }
        if (from === to) return
        setDraft(move(order, from, to))
        const name = nameOf(byId.get(order[from]!)!)
        setAnnouncement(t('reorderMoved', { name, position: to + 1, total: order.length }))
    }

    function onArrow(event: MouseEvent<HTMLButtonElement>, from: number, to: number) {
        const button = event.currentTarget
        moveTo(from, to)
        // Reordering the DOM can blur the pressed arrow; keep it, so it can be
        // pressed again.
        requestAnimationFrame(() => button.focus({ preventScroll: true }))
    }

    function onDragStart(event: PointerEvent<HTMLElement>, index: number) {
        if (drag || reorder.isPending || event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        setDrag({
            from: index,
            to: index,
            startY: event.pageY,
            offset: 0,
            heights: rowsOf(listRef.current).map((row) => row.getBoundingClientRect().height),
        })
    }

    function onDragMove(event: PointerEvent<HTMLElement>) {
        if (!drag) return
        const offset = event.pageY - drag.startY
        setDrag({ ...drag, offset, to: targetIndex(drag, offset) })
    }

    function onDrop() {
        if (!drag) return
        setDrag(null)
        moveTo(drag.from, drag.to)
    }

    function onSave() {
        if (!changed) {
            onClose()
            return
        }
        reorder.mutate({ sessionId, entryIds: order }, { onSuccess: onClose })
    }

    const arrowClass =
        'grid size-10 place-items-center rounded-full text-text-dim transition-colors duration-300 hover:bg-white/[0.04] hover:text-text disabled:opacity-25'

    return (
        <section aria-label={t('reorderTitle')}>
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display text-h3 tracking-tight">{t('reorderTitle')}</h2>
                <div className="ml-auto flex items-center gap-2">
                    <TrackedButton
                        analyticsId="session-reorder-cancel"
                        type="button"
                        onClick={onClose}
                        disabled={reorder.isPending}
                        className="rounded-full px-3 py-2 text-sm text-text-dim transition-colors duration-300 hover:text-text disabled:opacity-60"
                    >
                        {t('cancel')}
                    </TrackedButton>
                    <TrackedButton
                        analyticsId="session-reorder-save"
                        type="button"
                        onClick={onSave}
                        disabled={reorder.isPending || drag !== null}
                        className="rounded-full bg-pr/15 px-4 py-2 text-sm font-medium text-pr ring-1 ring-pr/30 transition-colors duration-300 hover:bg-pr/25 disabled:opacity-60"
                    >
                        {reorder.isPending ? t('saving') : t('save')}
                    </TrackedButton>
                </div>
            </div>
            <p className="mt-1 text-sm text-text-dim">{t('reorderHint')}</p>
            <FormError error={reorder.error ? errorMessage(reorder.error) : null} className="mt-3" />

            <ol ref={listRef} className="mt-4 flex flex-col gap-2">
                {order.map((id, index) => {
                    const name = nameOf(byId.get(id)!)
                    const dragged = drag?.from === index
                    const shift = shiftOf(index, drag)

                    return (
                        <li
                            key={id}
                            data-entry-id={id}
                            style={shift === 0 ? undefined : { transform: `translateY(${shift}px)` }}
                            className={cn(
                                'relative flex select-none items-center gap-1 rounded-2xl bg-surface py-1.5 pl-1 pr-2 ring-1',
                                dragged ? 'z-10 shadow-2xl ring-amber/60' : 'ring-hairline',
                                // Only while dragging: from the drop on, the slide takes over.
                                drag && !dragged && 'transition-transform duration-200',
                            )}
                        >
                            {/* `touch-none`: a finger on the handle drags instead of scrolling. */}
                            <span
                                aria-hidden
                                data-reorder-handle
                                onPointerDown={(event) => onDragStart(event, index)}
                                onPointerMove={onDragMove}
                                onPointerUp={onDrop}
                                onPointerCancel={() => setDrag(null)}
                                className={cn(
                                    'grid size-11 shrink-0 touch-none place-items-center text-text-faint',
                                    dragged ? 'cursor-grabbing text-amber' : 'cursor-grab',
                                )}
                            >
                                <Grip className="size-5" />
                            </span>
                            <span className="w-5 shrink-0 font-mono text-xs tabular-nums text-text-faint">
                                {index + 1}
                            </span>
                            <span className="min-w-0 flex-1 break-words text-sm text-text">{name}</span>
                            <TrackedButton
                                analyticsId="session-reorder-up"
                                type="button"
                                onClick={(event) => onArrow(event, index, index - 1)}
                                disabled={index === 0 || reorder.isPending}
                                aria-label={t('reorderUp', { name })}
                                className={arrowClass}
                            >
                                <ChevronDown className="size-5 rotate-180" />
                            </TrackedButton>
                            <TrackedButton
                                analyticsId="session-reorder-down"
                                type="button"
                                onClick={(event) => onArrow(event, index, index + 1)}
                                disabled={index === order.length - 1 || reorder.isPending}
                                aria-label={t('reorderDown', { name })}
                                className={arrowClass}
                            >
                                <ChevronDown className="size-5" />
                            </TrackedButton>
                        </li>
                    )
                })}
            </ol>
            <p aria-live="polite" className="sr-only">
                {announcement}
            </p>
        </section>
    )
}
