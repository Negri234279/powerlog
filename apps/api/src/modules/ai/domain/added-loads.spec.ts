import { describe, expect, it } from 'vitest'

import { planDraftSet } from '../../../../tests/mothers/ai'
import { withAddedLoads } from './added-loads'

const open = planDraftSet({ plannedWeightKg: null, plannedReps: 8, rpe: 8 })

describe('withAddedLoads', () => {
    it('works the load out from the estimated max', () => {
        expect(withAddedLoads([open], 'barbell', 120)[0]?.plannedWeightKg).toBe(87.5)
    })

    it('leaves it open with no record of the lift, or on a bodyweight one', () => {
        expect(withAddedLoads([open], 'barbell', null)[0]?.plannedWeightKg).toBeNull()
        expect(withAddedLoads([open], 'bodyweight', 90)[0]?.plannedWeightKg).toBeNull()
    })

    it('keeps the weight the athlete named', () => {
        expect(withAddedLoads([{ ...open, plannedWeightKg: 10 }], 'dumbbell', 40)[0]?.plannedWeightKg).toBe(10)
    })

    it('makes a dropset lighter on every drop', () => {
        const segment = { plannedWeightKg: null, plannedReps: 8, restSeconds: null }
        const dropset = { ...open, technique: { kind: 'dropset' as const, segments: [segment, segment] } }

        const [set] = withAddedLoads([dropset], 'barbell', 120)

        expect(set?.technique?.segments.map(({ plannedWeightKg }) => plannedWeightKg)).toEqual([70, 55])
    })
})
