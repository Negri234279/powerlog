import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { SessionPlanContextMother } from '../../../../../tests/mothers/ai'
import { buildPlanUserPrompt, PLAN_SYSTEM_PROMPT, SESSION_PLAN_PROMPT_VERSION } from './plan-prompt.service'

describe('SESSION_PLAN_PROMPT_VERSION', () => {
    it('goes up whenever what the model is told changes', () => {
        const told = PLAN_SYSTEM_PROMPT + buildPlanUserPrompt(SessionPlanContextMother.create())
        const fingerprint = createHash('sha256').update(told).digest('hex').slice(0, 12)

        // Failing? The prompt changed: raise the version and paste the new fingerprint.
        expect({ version: SESSION_PLAN_PROMPT_VERSION, fingerprint }).toEqual({
            version: 2,
            fingerprint: '0b946c1cad77',
        })
    })
})
