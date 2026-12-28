import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { MesocycleDesignContextMother } from '../../../../../tests/mothers/ai/mesocycle-design-context.mother'
import { buildMesocycleUserPrompt, MESOCYCLE_PROMPT_VERSION, MESOCYCLE_SYSTEM_PROMPT } from './mesocycle-prompt.service'

const REQUEST = { weeks: 4, trainingDays: [0, 2], goal: 'strength', prompt: null }

describe('MESOCYCLE_PROMPT_VERSION', () => {
    it('goes up whenever what the model is told changes', () => {
        const context = MesocycleDesignContextMother.create({
            muscleVolume: [{ muscle: 'chest', usualPerWeek: 10, last7Days: 8 }],
        })
        const told = MESOCYCLE_SYSTEM_PROMPT + buildMesocycleUserPrompt(context, REQUEST)
        const fingerprint = createHash('sha256').update(told).digest('hex').slice(0, 12)

        // Failing? The prompt changed: raise the version and paste the new fingerprint.
        expect({ version: MESOCYCLE_PROMPT_VERSION, fingerprint }).toEqual({ version: 2, fingerprint: 'ed6077635058' })
    })
})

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
