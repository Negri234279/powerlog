import { describe, expect, it } from 'vitest'

import { FakeClock, InMemoryWorkoutSessionRepository } from '../../../../../../tests/doubles/workouts'
import { FakeCoachLinks } from '../../../../../../tests/doubles/shared'
import { WorkoutSessionMother } from '../../../../../../tests/mothers/workouts'
import { RepsVO } from '../../../domain/value-objects/reps.vo'
import { WeightVO } from '../../../domain/value-objects/weight.vo'
import { UpdateSetCommand } from './update-set.command'
import { UpdateSetHandler } from './update-set.handler'

const NOW = new Date('2026-01-01T00:00:00.000Z')

function setup() {
    const session = WorkoutSessionMother.empty({ id: 's-1', userId: 'u-1' })
    session.addEntry({ id: 'e-1', exerciseId: 'x-1' }, NOW)
    session.addSet('e-1', { id: 'set-1', weight: WeightVO.create(100), reps: RepsVO.create(5) }, NOW)
    const sessions = new InMemoryWorkoutSessionRepository([session])
    const handler = new UpdateSetHandler(sessions, new FakeCoachLinks(), new FakeClock(NOW))
    return { handler }
}

describe('UpdateSetHandler', () => {
    it('edits the weight and recomputes e1RM', async () => {
        const { handler } = setup()

        const view = await handler.execute(new UpdateSetCommand('u-1', 's-1', 'e-1', 'set-1', { weight: 110 }))

        expect(view.entries[0]!.sets[0]!.weightKg).toBe(110)
        expect(view.entries[0]!.sets[0]!.e1rmKg).toBe(128.33)
    })

    it('clears a value with null and nulls the derived e1RM', async () => {
        const { handler } = setup()

        const view = await handler.execute(new UpdateSetCommand('u-1', 's-1', 'e-1', 'set-1', { reps: null }))

        expect(view.entries[0]!.sets[0]!.reps).toBeNull()
        expect(view.entries[0]!.sets[0]!.e1rmKg).toBeNull()
    })

    it('sets, leaves and swaps the planned intensity', async () => {
        const { handler } = setup()
        const edit = async (fields: UpdateSetCommand['fields']) =>
            (await handler.execute(new UpdateSetCommand('u-1', 's-1', 'e-1', 'set-1', fields))).entries[0]!.sets[0]!

        expect((await edit({ plannedRpe: '8' })).plannedRpe).toEqual({ min: 8, max: 8 })
        expect((await edit({ weight: 110 })).plannedRpe).toEqual({ min: 8, max: 8 })
        expect(await edit({ plannedRpe: null, plannedRir: '1-2' })).toMatchObject({
            plannedRpe: null,
            plannedRir: { min: 1, max: 2 },
        })
    })

    it('leaves the outcome alone when the edit does not mention it', async () => {
        const { handler } = setup()
        await handler.execute(new UpdateSetCommand('u-1', 's-1', 'e-1', 'set-1', { outcome: 'success' }))

        const view = await handler.execute(new UpdateSetCommand('u-1', 's-1', 'e-1', 'set-1', { weight: 110 }))

        expect(view.entries[0]!.sets[0]!.outcome).toBe('success')
    })

    it('corrects a mis-marked outcome', async () => {
        const { handler } = setup()
        await handler.execute(new UpdateSetCommand('u-1', 's-1', 'e-1', 'set-1', { outcome: 'success' }))

        const view = await handler.execute(new UpdateSetCommand('u-1', 's-1', 'e-1', 'set-1', { outcome: 'failed' }))

        expect(view.entries[0]!.sets[0]!.outcome).toBe('failed')
    })

    it('sends a set back to pending with a null outcome, keeping its logged numbers', async () => {
        const { handler } = setup()
        await handler.execute(new UpdateSetCommand('u-1', 's-1', 'e-1', 'set-1', { outcome: 'success' }))

        const view = await handler.execute(new UpdateSetCommand('u-1', 's-1', 'e-1', 'set-1', { outcome: null }))

        // Un-marking is a correction of the outcome, not of the training done.
        expect(view.entries[0]!.sets[0]!).toMatchObject({ outcome: null, weightKg: 100, reps: 5 })
    })
})
