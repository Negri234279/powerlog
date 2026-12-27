import { describe, expect, it } from 'vitest'

import { fillMesocycleLoads } from '../../application/services/mesocycle-load-filler'
import {
    DEFAULT_PROGRESSION,
    type DraftMesocycleDay,
    type MesocycleDraftProposal,
    type MesocycleProgression,
} from '../../domain/entities/ai-mesocycle-draft.entity'
import { expandMicrocycles } from '../../domain/mesocycle-expander'
import { CATALOG } from '../shared/catalog'
import { MESOCYCLE_CASES } from './mesocycle-cases'
import { scoreMesocycle } from './score-mesocycle'

const bySlug = new Map(CATALOG.map((exercise) => [exercise.slug, exercise]))

const caseNamed = (name: string) => {
    const found = MESOCYCLE_CASES.find((testCase) => testCase.name === name)
    if (!found) throw new Error(`no case ${name}`)

    return found
}

/** One list of `[slug, sets]` per training day of the case. */
function failed(
    name: string,
    week: [slug: string, sets: number][][],
    options: { rpe?: number; progression?: Partial<MesocycleProgression> } = {},
): string[] {
    const testCase = caseNamed(name)
    const { context, request } = testCase
    const days: DraftMesocycleDay[] = week.map((exercises, index) => ({
        dayOffset: request.trainingDays[index] ?? 0,
        label: null,
        exercises: exercises.map(([slug, count]) => ({
            exerciseId: slug,
            slug,
            name: slug,
            notes: null,
            sets: Array.from({ length: count }, (_, position) => ({
                order: position + 1,
                plannedWeightKg: null,
                plannedReps: 5,
                rpe: options.rpe ?? 7,
                rir: null,
                notes: null,
                technique: null,
            })),
        })),
    }))
    const progression = {
        ...DEFAULT_PROGRESSION,
        weeklyIntensityStepPct: 2.5,
        deloadWeeks: [3],
        ...options.progression,
    }
    const loaded = fillMesocycleLoads(days, bySlug, context.strength)
    const proposal: MesocycleDraftProposal = {
        name: 'Bloque',
        days: loaded,
        progression,
        microcycles: expandMicrocycles(loaded, progression, request.weeks, {
            e1rmBySlug: new Map(context.strength.map((lift) => [lift.slug, lift.e1rmKg])),
            equipmentBySlug: new Map(CATALOG.map((exercise) => [exercise.slug, exercise.equipment])),
        }),
    }

    return scoreMesocycle(testCase, proposal)
        .checks.filter((check) => !check.ok)
        .map((check) => check.rule)
}

describe('mesocycle cases', () => {
    it('have unique names, and only strength on exercises that exist', () => {
        expect(new Set(MESOCYCLE_CASES.map((testCase) => testCase.name)).size).toBe(MESOCYCLE_CASES.length)
        expect(
            MESOCYCLE_CASES.flatMap(({ context }) => context.strength).filter(({ slug }) => !bySlug.has(slug)),
        ).toEqual([])
    })
})

describe('scoreMesocycle', () => {
    const DAY: [string, number][] = [
        ['back-squat', 3],
        ['bench-press', 3],
        ['barbell-row', 3],
    ]

    it('gives full marks to a careful return after a break', () => {
        expect(failed('vuelta-tras-paron', [DAY, DAY, DAY])).toEqual([])
    })

    it('flags starting hard and with too much after a break', () => {
        const heavy = DAY.map(([slug]): [string, number] => [slug, 5])

        expect(failed('vuelta-tras-paron', [heavy, heavy, heavy], { rpe: 9 })).toEqual([
            'too_much_volume',
            'too_much_volume',
            'too_much_volume',
            'too_hard',
        ])
    })

    it('flags doubling the usual week, and halving it', () => {
        // Usual: 7 sets each of chest, back and quads.
        const week = (squat: number): [string, number][][] => [
            [
                ['back-squat', squat],
                ['overhead-press', 2],
            ],
            [
                ['bench-press', 6],
                ['barbell-row', 6],
                ['romanian-deadlift', 3],
            ],
        ]

        expect(failed('dos-dias-cuerpo-completo', week(7))).toEqual([])
        expect(failed('dos-dias-cuerpo-completo', week(14))).toContain('volume_jump')
        expect(failed('dos-dias-cuerpo-completo', week(3))).toEqual(['volume_drop'])
    })

    it('holds a limited athlete to what they said they have', () => {
        const home: [string, number][] = [
            ['goblet-squat', 3],
            ['dumbbell-bench-press', 3],
        ]

        expect(failed('casa-con-mancuernas', [home, home, home])).not.toContain('equipment')
        expect(failed('casa-con-mancuernas', [home, home, DAY])).toContain('equipment')
    })

    it('notices a block where every week is the same', () => {
        expect(
            failed('vuelta-tras-paron', [DAY, DAY, DAY], {
                progression: { weeklyIntensityStepPct: 0, deloadWeeks: [] },
            }),
        ).toEqual(['no_progression'])
    })
})
