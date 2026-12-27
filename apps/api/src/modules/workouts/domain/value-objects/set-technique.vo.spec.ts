import { describe, expect, it } from 'vitest'

import { WorkoutSetEntity } from '../entities/workout-set.entity'
import { InvalidSetTechniqueError } from '../errors/workouts.errors'
import { RepsRangeVO } from './reps-range.vo'
import { RepsVO } from './reps.vo'
import { type SetSegment, SetTechniqueVO } from './set-technique.vo'
import { WeightRangeVO } from './weight-range.vo'
import { WeightVO } from './weight.vo'

const EMPTY: SetSegment = { plannedWeight: null, plannedReps: null, restSeconds: null, weight: null, reps: null }
const planned = (kg: number, reps: number): SetSegment => ({
    ...EMPTY,
    plannedWeight: WeightRangeVO.create(kg),
    plannedReps: RepsRangeVO.create(reps),
})
const done = (kg: number | null, reps: number) => ({
    weight: kg === null ? null : WeightVO.create(kg),
    reps: RepsVO.create(reps),
})

describe('SetTechniqueVO', () => {
    it('allows a technique without segments', () => {
        expect(SetTechniqueVO.create('dropset', []).segments).toEqual([])
    })

    it.each([
        ['too many segments', Array.from({ length: 11 }, () => EMPTY)],
        ['a negative pause', [{ ...EMPTY, restSeconds: -1 }]],
        ['an endless pause', [{ ...EMPTY, restSeconds: 601 }]],
        ['a fractional pause', [{ ...EMPTY, restSeconds: 1.5 }]],
    ])('rejects %s', (_case, segments) => {
        expect(() => SetTechniqueVO.create('rest_pause', segments)).toThrow(InvalidSetTechniqueError)
    })
})

describe('a set with a technique', () => {
    it('counts the drops as extra work and keeps the e1RM of the main segment', () => {
        const set = WorkoutSetEntity.create({
            id: 's',
            order: 1,
            technique: SetTechniqueVO.create('dropset', [planned(80, 6), planned(60, 8)]),
        })

        set.markOutcome(
            'success',
            { weight: WeightVO.create(100), reps: RepsVO.create(8) },
            {
                kind: 'dropset',
                segments: [done(80, 6), done(60, 8)],
            },
        )

        expect(set.extraVolumeKg).toBe(80 * 6 + 60 * 8)
        expect(set.extraReps).toBe(14)
        expect(set.e1rmKg).toBe(
            WorkoutSetEntity.create({ id: 'x', order: 1, weight: WeightVO.create(100), reps: RepsVO.create(8) }).e1rmKg,
        )
    })

    it('reads a segment without weight as the main weight', () => {
        const set = WorkoutSetEntity.create({ id: 's', order: 1 })

        set.markOutcome(
            'success',
            { weight: WeightVO.create(100), reps: RepsVO.create(8) },
            {
                kind: 'rest_pause',
                segments: [done(null, 3), done(null, 2)],
            },
        )

        expect(set.technique?.kind).toBe('rest_pause')
        expect(set.extraVolumeKg).toBe(500)
    })

    it('keeps the planned kind and targets when performed differently', () => {
        const set = WorkoutSetEntity.create({
            id: 's',
            order: 1,
            technique: SetTechniqueVO.create('dropset', [planned(80, 6), planned(60, 8)]),
        })

        set.markOutcome('success', {}, { kind: 'cluster', segments: [done(75, 5)] })

        expect(set.technique?.kind).toBe('dropset')
        expect(set.technique?.segments[0]?.plannedWeight?.min.value).toBe(80)
        expect(set.technique?.segments[0]?.weight?.value).toBe(75)
        expect(set.technique?.segments[1]?.plannedReps?.min.value).toBe(8)
        expect(set.technique?.segments[1]?.reps).toBeNull()
    })

    it('leaves the technique alone in an edit that does not mention it, and clears it with null', () => {
        const set = WorkoutSetEntity.create({ id: 's', order: 1, technique: SetTechniqueVO.create('cluster', []) })

        set.update({ reps: RepsVO.create(5) })
        expect(set.technique?.kind).toBe('cluster')

        set.update({ technique: null })
        expect(set.technique).toBeNull()
        expect(set.extraVolumeKg).toBe(0)
    })
})
