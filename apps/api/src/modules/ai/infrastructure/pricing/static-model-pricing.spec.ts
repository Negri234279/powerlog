import { describe, expect, it } from 'vitest'

import { computeCost } from '../../domain/pricing/model-price'
import { StaticModelPricing } from './static-model-pricing'

describe('StaticModelPricing', () => {
    const pricing = new StaticModelPricing()

    it.each([
        ['claude-opus-5-6', 4, 20],
        ['claude-opus-5', 5, 25],
        ['claude-sonnet-5-6', 2, 10],
        ['claude-sonnet-5', 2, 10],
        ['claude-haiku-5-5', 0.1, 0.5],
    ])('prices %s at its own rate, not that of a shorter id', (model, input, output) => {
        expect(pricing.priceFor('anthropic', model)).toMatchObject({
            inputUsdPerMTok: input,
            outputUsdPerMTok: output,
        })
    })

    it('prices a date-suffixed id as the model it extends', () => {
        expect(pricing.priceFor('anthropic', 'claude-haiku-5-5-20261201')).toEqual(
            pricing.priceFor('anthropic', 'claude-haiku-5-5'),
        )
    })

    it.each([
        ['claude-opus-5-6', 0.2],
        ['claude-sonnet-5-6', 0.1],
        ['claude-haiku-5-5', 0.01],
    ])('charges %s cache reads at the published rate', (model, expected) => {
        const price = pricing.priceFor('anthropic', model)
        if (!price) throw new Error('expected a price')

        const cost = computeCost(price, { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 1_000_000 })
        expect(cost.totalCost).toBeCloseTo(expected)
    })

    it('has no price for a model it does not know', () => {
        expect(pricing.priceFor('anthropic', 'claude-unknown-1')).toBeNull()
    })
})
