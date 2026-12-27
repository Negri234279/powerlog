import { describe, expect, it } from 'vitest'

import type { AthleteStrength, CatalogExercise } from '../../../../shared/contracts/mesocycle-design-context'
import type { DraftMesocycleDay, DraftMesocycleSet } from '../../domain/entities/ai-mesocycle-draft.entity'
import { fillMesocycleLoads } from './mesocycle-load-filler'

const catalogEntry = (slug: string, equipment: string): CatalogExercise => ({
    exerciseId: `id-${slug}`,
    slug,
    name: slug,
    category: 'squat',
    equipment,
    primaryMuscle: 'quads',
})

const catalog: ReadonlyMap<string, CatalogExercise> = new Map([
    ['low-bar-squat', catalogEntry('low-bar-squat', 'barbell')],
    ['push-up', catalogEntry('push-up', 'bodyweight')],
    ['bench-press', catalogEntry('bench-press', 'barbell')],
])

const strength: AthleteStrength[] = [{ slug: 'low-bar-squat', e1rmKg: 180, lastTrainedAt: new Date() }]

const set = (overrides: Partial<DraftMesocycleSet> = {}): DraftMesocycleSet => ({
    order: 1,
    plannedWeightKg: null,
    plannedReps: 5,
    rpe: 8,
    rir: null,
    notes: null,
    ...overrides,
})

const daysWith = (slug: string, sets: DraftMesocycleSet[]): DraftMesocycleDay[] => [
    { dayOffset: 0, label: null, exercises: [{ exerciseId: `id-${slug}`, slug, name: slug, notes: null, sets }] },
]

const firstSetWeight = (days: DraftMesocycleDay[]) => days[0]?.exercises[0]?.sets[0]?.plannedWeightKg

describe('fillMesocycleLoads', () => {
    it('computes the weight from the athlete’s e1RM, reps and intensity', () => {
        // 5 reps @ RPE 8 → 7 RTF → 81.1% of 180 = 146.0 → nearest 2.5 → 145.
        const filled = fillMesocycleLoads(daysWith('low-bar-squat', [set()]), catalog, strength)

        expect(firstSetWeight(filled)).toBe(145)
    })

    it('derives the segments from the main load, and leaves them open without one', () => {
        const technique: DraftMesocycleSet['technique'] = {
            kind: 'dropset',
            segments: [
                { loadPct: 80, plannedWeightKg: null, plannedReps: 8, restSeconds: null },
                { loadPct: null, plannedWeightKg: null, plannedReps: 5, restSeconds: null },
            ],
        }
        const weights = (slug: string) =>
            fillMesocycleLoads(
                daysWith(slug, [set({ technique })]),
                catalog,
                strength,
            )[0]?.exercises[0]?.sets[0]?.technique?.segments.map((segment) => segment.plannedWeightKg)

        expect(weights('low-bar-squat')).toEqual([115, null]) // 145 × 0.8 = 116
        expect(weights('bench-press')).toEqual([null, null])
    })

    it('leaves the weight null for a lift the athlete has no e1RM on', () => {
        const filled = fillMesocycleLoads(daysWith('bench-press', [set()]), catalog, strength)

        expect(firstSetWeight(filled)).toBeNull()
    })

    it('leaves the weight null for a bodyweight movement', () => {
        const filled = fillMesocycleLoads(daysWith('push-up', [set()]), catalog, strength)

        expect(firstSetWeight(filled)).toBeNull()
    })

    it('leaves the weight null for a set with no target reps', () => {
        const filled = fillMesocycleLoads(daysWith('low-bar-squat', [set({ plannedReps: null })]), catalog, strength)

        expect(firstSetWeight(filled)).toBeNull()
    })
})
