import { describe, expect, it } from 'vitest'

import { MesocycleDesignContextMother } from '../../../../../tests/mothers/ai/mesocycle-design-context.mother'
import { buildMesocycleUserPrompt } from './mesocycle-prompt.service'

const REQUEST = { weeks: 4, trainingDays: [0, 2], goal: 'strength', prompt: null }

describe('buildMesocycleUserPrompt', () => {
    it('says how long ago each lift was trained and what the usual week looks like', () => {
        const prompt = buildMesocycleUserPrompt(
            MesocycleDesignContextMother.create({
                muscleVolume: [
                    { muscle: 'chest', usualPerWeek: 11.5, last7Days: 4 },
                    { muscle: 'quads', usualPerWeek: null, last7Days: 6 },
                ],
            }),
            REQUEST,
        )

        expect(prompt).toContain('low-bar-squat | e1RM 180 kg | last trained 12 days ago')
        expect(prompt).toContain('chest | usual 11.5 | last 7 days 4')
        // A first week of training is all the habit there is.
        expect(prompt).toContain('quads | usual 6 | last 7 days 6')
    })

    it('says so when there is nothing recent, rather than leaving a gap', () => {
        const prompt = buildMesocycleUserPrompt(MesocycleDesignContextMother.withoutHistory(), REQUEST)

        expect(prompt).toContain('no logged training')
        expect(prompt).toContain('No sets in the last five weeks')
    })
})
