import { describe, expect, it } from 'vitest'

import type { ExerciseHistoryContext, PerformedSetContext } from '../../../shared/contracts/session-plan-context'
import { daysSinceLast, isLoadLeap, strengthToday, strengthTrend } from './recent-strength'

const TODAY = new Date('2026-06-15T09:00:00Z')

type Lifted = [weightKg: number, reps: number, rpe?: number]

const session = (daysAgo: number, ...sets: Lifted[]): ExerciseHistoryContext => ({
    performedAt: new Date(TODAY.getTime() - daysAgo * 86_400_000),
    sessionNotes: null,
    exerciseNotes: null,
    sets: sets.map(
        ([weightKg, reps, rpe]): PerformedSetContext => ({
            weightKg,
            reps,
            rpe: rpe ?? null,
            rir: null,
            e1rmKg: null,
            plannedWeightKg: null,
            plannedReps: null,
            outcome: null,
            notes: null,
            technique: null,
        }),
    ),
})

describe('daysSinceLast', () => {
    it('counts from the latest session, bodyweight ones included', () => {
        expect(daysSinceLast([session(11, [0, 8]), session(4, [0, 10])], TODAY)).toBe(4)
        expect(daysSinceLast([], TODAY)).toBeNull()
    })
})

describe('strengthTrend', () => {
    it('measures the change from the oldest session, whatever the order', () => {
        const falling = [session(18, [120, 7]), session(11, [120, 5]), session(4, [120, 4])]

        // 7 reps to failure is 81.1% on the chart and 5 is 86.3%.
        expect(strengthTrend(falling)).toEqual({ changePercent: -6, overDays: 14 })
        expect(strengthTrend(falling.slice().reverse())?.changePercent).toBe(-6)
    })

    it('does not take one light day for weakness', () => {
        const history = [session(4, [85, 5]), session(11, [105, 5]), session(18, [100, 5])]

        expect(strengthTrend(history)?.changePercent).toBe(5)
    })

    it('does not see a change where only the noting of RPE changed', () => {
        const history = [session(4, [100, 5]), session(11, [100, 5, 7]), session(18, [100, 5, 7])]

        expect(strengthTrend(history)?.changePercent).toBe(0)
    })

    it('leaves out a mistyped set', () => {
        const history = [
            session(4, [80, 8, 8], [180, 8, 8], [80, 8, 8]),
            session(11, [80, 8, 8]),
            session(18, [80, 8, 8]),
        ]

        expect(strengthTrend(history)?.changePercent).toBe(0)
    })

    it('keeps the top set when the warm-up is logged too', () => {
        const ramp = (daysAgo: number, top: number) => session(daysAgo, [20, 10], [60, 5], [100, 5], [top, 5])

        expect(strengthTrend([ramp(4, 140), ramp(11, 137.5), ramp(18, 133.3)])?.changePercent).toBe(5)
    })

    it('needs three sessions with load', () => {
        expect(strengthTrend([session(4, [100, 5]), session(11, [90, 5])])).toBeNull()
        expect(strengthTrend([session(4, [0, 9]), session(11, [0, 8]), session(18, [0, 7])])).toBeNull()
    })
})

describe('isLoadLeap', () => {
    const at = (weightKg: number, reps: number, rpe: number | null = 8) => ({ weightKg, reps, rpe, rir: null })

    it('flags what is far beyond the best recent session, in kilos or in reps', () => {
        const history = [session(4, [100, 5, 8])]

        expect(isLoadLeap(history, at(105, 5))).toBe(false)
        expect(isLoadLeap(history, at(125, 5))).toBe(true)
        expect(isLoadLeap(history, at(100, 12))).toBe(true)
    })

    it('goes by the best session, not a light last one', () => {
        expect(isLoadLeap([session(4, [60, 5, 6]), session(11, [100, 5, 8], [100, 5, 8])], at(100, 5))).toBe(false)
    })

    it('always allows one more plate', () => {
        expect(isLoadLeap([session(4, [10, 12, 8])], at(12.5, 12))).toBe(false)
    })

    it('has no opinion without history', () => {
        expect(isLoadLeap([], at(200, 5))).toBe(false)
    })
})

describe('strengthToday', () => {
    const after = (days: number) =>
        strengthToday(
            { slug: 'squat', e1rmKg: 150, lastTrainedAt: new Date(TODAY.getTime() - days * 86_400_000) },
            TODAY,
        ).e1rmKg

    it('takes a mark at face value for four weeks, and lowers it after longer breaks', () => {
        expect([after(0), after(28), after(29), after(84), after(85)]).toEqual([150, 150, 135, 135, 120])
    })
})
