import type { EventBus } from '@nestjs/cqrs'
import type { PinoLogger } from 'nestjs-pino'

import { AiError } from '../../../../ai/ai.errors'
import {
    type AiProvider,
    type LlmCompletion,
    type LlmCompletionRequest,
    type LlmModel,
    LlmProviderClient,
} from '../../../../ai/llm-provider.port'
import { LlmProviderRegistry } from '../../../../ai/llm-provider.registry'
import type { ProfileSnapshotReader } from '../../../../shared/contracts/profile-snapshot-reader'
import type { AiProviderResolver } from '../../application/services/ai-provider-resolver.service'
import { AiConversation } from '../../application/services/ai-conversation.service'
import { SetPrescriber } from '../../application/services/set-prescriber.service'
import type { SecretCipher } from '../../application/ports/secret-cipher.port'
import { AiProviderConfigAggregate } from '../../domain/entities/ai-provider-config.entity'
import { InvalidAiPlanResponseError } from '../../domain/errors/ai-plan.errors'
import { computeCost } from '../../domain/pricing/model-price'
import { AiProviderVO } from '../../domain/value-objects/ai-provider.vo'
import { ApiKeyVO } from '../../domain/value-objects/api-key.vo'
import type { EncryptedSecretVO } from '../../domain/value-objects/encrypted-secret.vo'
import { StaticModelPricing } from '../../infrastructure/pricing/static-model-pricing'
import type { RunResult } from './compare-runs'
import { scoreSessionPlan } from './score-session-plan'
import type { SessionCase } from './session-cases'

const pricing = new StaticModelPricing()

/** Passes calls through, noting what they cost and why a retry was asked for. */
class RecordingClient extends LlmProviderClient {
    readonly provider: AiProvider
    readonly rejections: string[] = []
    costUsd: number | null = 0

    constructor(private readonly inner: LlmProviderClient) {
        super()
        this.provider = inner.provider
    }

    listModels(apiKey: string): Promise<LlmModel[]> {
        return this.inner.listModels(apiKey)
    }

    async complete(request: LlmCompletionRequest): Promise<LlmCompletion> {
        // The conversation reports a refused answer by asking again, with the reason.
        const last = request.messages.at(-1)
        if (request.messages.length > 1 && last) {
            this.rejections.push((last.content.split('\n')[0] ?? '').replace('Your previous answer was rejected: ', ''))
        }

        const completion = await this.inner.complete(request)
        const price = pricing.priceFor(this.provider, completion.model)
        this.costUsd =
            price && this.costUsd !== null ? this.costUsd + computeCost(price, completion.usage).totalCost : null

        return completion
    }
}

/**
 * Runs one case through the very service the app uses — prompt, parser, retry and
 * all — so whatever changes there is what gets measured. Only the edges are
 * stubbed: no database, no encryption, no usage events.
 */
export async function runSessionCase(
    testCase: SessionCase,
    options: { client: LlmProviderClient; model: string; apiKey: string },
): Promise<RunResult> {
    const client = new RecordingClient(options.client)
    const cipher = { decrypt: () => ApiKeyVO.create(options.apiKey) } as unknown as SecretCipher
    const logger = {
        setContext: () => undefined,
        warn: ({ err }: { err: Error }) => client.rejections.push(err.message),
    } as unknown as PinoLogger
    const events = { publish: () => undefined } as unknown as EventBus
    const profiles = { read: async () => ({ locale: 'es' }) } as unknown as ProfileSnapshotReader
    const conversation = new AiConversation(cipher, new LlmProviderRegistry([client]), logger, events, profiles)
    const prescriber = new SetPrescriber(undefined as unknown as AiProviderResolver, conversation)
    const config = AiProviderConfigAggregate.create({
        userId: 'eval',
        provider: AiProviderVO.create(client.provider),
        encryptedKey: undefined as unknown as EncryptedSecretVO,
        keyLast4: '',
        model: options.model,
        now: new Date(),
    })

    const startedAt = performance.now()
    const finish = (outcome: Pick<RunResult, 'plan' | 'score' | 'providerError'>): RunResult => ({
        caseName: testCase.name,
        ...outcome,
        rejections: client.rejections,
        costUsd: client.costUsd,
        seconds: (performance.now() - startedAt) / 1000,
    })

    try {
        const plan = await prescriber.prescribe(config, testCase.context, { extraInfo: testCase.extraInfo })

        return finish({ plan, score: scoreSessionPlan(testCase, plan.sets), providerError: null })
    } catch (error) {
        if (error instanceof InvalidAiPlanResponseError) {
            return finish({ plan: null, score: null, providerError: null })
        }
        if (error instanceof AiError) return finish({ plan: null, score: null, providerError: error.message })

        throw error
    }
}
