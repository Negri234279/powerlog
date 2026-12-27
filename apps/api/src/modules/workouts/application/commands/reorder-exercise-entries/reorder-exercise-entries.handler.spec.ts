import { describe, expect, it } from 'vitest'

import { FakeCoachLinks } from '../../../../../../tests/doubles/shared'
import { FakeClock, InMemoryWorkoutSessionRepository } from '../../../../../../tests/doubles/workouts'
import { WorkoutSessionMother } from '../../../../../../tests/mothers/workouts'
import { WorkoutSessionNotFoundError } from '../../../domain/errors/workouts.errors'
import { ReorderExerciseEntriesCommand } from './reorder-exercise-entries.command'
import { ReorderExerciseEntriesHandler } from './reorder-exercise-entries.handler'

const NOW = new Date('2026-01-01T00:00:00.000Z')

function setup() {
    const session = WorkoutSessionMother.empty({ id: 's-1', userId: 'u-1' })
    session.addEntry({ id: 'e-1', exerciseId: 'x-1' }, NOW)
    session.addEntry({ id: 'e-2', exerciseId: 'x-2' }, NOW)
    const sessions = new InMemoryWorkoutSessionRepository([session])
    return { sessions, handler: new ReorderExerciseEntriesHandler(sessions, new FakeCoachLinks(), new FakeClock(NOW)) }
}

describe('ReorderExerciseEntriesHandler', () => {
    it('saves the new order and returns the session with it', async () => {
        const { sessions, handler } = setup()

        const view = await handler.execute(new ReorderExerciseEntriesCommand('u-1', 's-1', ['e-2', 'e-1']))

        expect(view.entries.map((e) => [e.id, e.order])).toEqual([
            ['e-2', 1],
            ['e-1', 2],
        ])
        expect((await sessions.findById('s-1'))?.entries.map((e) => e.id)).toEqual(['e-2', 'e-1'])
    })

    it("does not touch someone else's session", async () => {
        const { handler } = setup()

        await expect(handler.execute(new ReorderExerciseEntriesCommand('u-2', 's-1', ['e-2', 'e-1']))).rejects.toThrow(
            WorkoutSessionNotFoundError,
        )
    })
})
