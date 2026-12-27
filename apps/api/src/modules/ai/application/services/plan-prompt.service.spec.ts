import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { MesocycleDesignContextMother, planDraftSet, SessionPlanContextMother } from '../../../../../tests/mothers/ai'
import {
    buildPlanSystem,
    buildPlanUserPrompt,
    buildRefinePrompt,
    SESSION_PLAN_PROMPT_VERSION,
} from './plan-prompt.service'

describe('SESSION_PLAN_PROMPT_VERSION', () => {
    it('goes up whenever what the model is told changes', () => {
        const context = SessionPlanContextMother.create()
        const library = MesocycleDesignContextMother.create()
        const added = [{ entryId: 'entry-1', exerciseId: 'exercise-1', slug: 'bench-press' }]
        const told = JSON.stringify([
            buildPlanSystem(library),
            buildPlanUserPrompt(context),
            buildPlanUserPrompt(context, 'a request', library),
            buildRefinePrompt('a change', [planDraftSet()], added),
        ])
        const fingerprint = createHash('sha256').update(told).digest('hex').slice(0, 12)

        // Failing? The prompt changed: raise the version and paste the new fingerprint.
        expect({ version: SESSION_PLAN_PROMPT_VERSION, fingerprint }).toEqual({
            version: 3,
            fingerprint: 'd7262191568f',
        })
    })
})
