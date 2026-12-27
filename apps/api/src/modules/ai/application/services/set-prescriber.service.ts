import { Injectable } from '@nestjs/common'

import type { AiProvider } from '../../../../shared/ai-provider'
import type { LlmMessage } from '../../../../ai/llm-provider.port'
import type { MesocycleDesignContext } from '../../../../shared/contracts/mesocycle-design-context'
import type { SessionPlanContext } from '../../../../shared/contracts/session-plan-context'
import type { AiProviderConfigAggregate } from '../../domain/entities/ai-provider-config.entity'
import { InvalidAiPlanResponseError } from '../../domain/errors/ai-plan.errors'
import { withAddedLoads } from '../../domain/added-loads'
import { isLoadLeap, strengthToday } from '../../domain/recent-strength'
import { AiConversation } from './ai-conversation.service'
import { AiProviderResolver } from './ai-provider-resolver.service'
import { ModelAnswerRejection } from './model-answer'
import { buildPlanSystem, buildPlanUserPrompt } from './plan-prompt.service'
import { type ParsedPlan, parsePlanResponse } from './plan-response.parser'

@Injectable()
export class SetPrescriber {
    constructor(
        private readonly resolver: AiProviderResolver,
        private readonly conversation: AiConversation,
    ) {}

    /** The provider the user's AI features run on: their default, and enabled. */
    async resolveConfig(userId: string): Promise<AiProviderConfigAggregate> {
        return this.resolver.resolve(userId)
    }

    /** The config for a specific provider (a refinement runs on the draft's own). */
    async resolveConfigForProvider(userId: string, provider: AiProvider): Promise<AiProviderConfigAggregate> {
        return this.resolver.resolveProvider(userId, provider)
    }

    /**
     * Asks the model to program the session. `thread` carries the refinement
     * conversation so far (empty on the first proposal), and `model` forces the
     * draft's model on a refinement so the conversation stays on one model.
     *
     * `library` lets it add exercises from the catalog. Give it only when the athlete
     * wrote something: adding is always their idea, never the model's.
     */
    async prescribe(
        config: AiProviderConfigAggregate,
        context: SessionPlanContext,
        options: {
            thread?: readonly LlmMessage[]
            extraInfo?: string | null
            model?: string
            library?: MesocycleDesignContext | null
        } = {},
    ): Promise<ParsedPlan> {
        const expectedEntryIds = context.exercises.map((exercise) => exercise.entryId)
        const library = options.library
            ? {
                  ...options.library,
                  strength: options.library.strength.map((lift) => strengthToday(lift, options.library!.today)),
              }
            : null
        const e1rmBySlug = new Map(library?.strength.map((lift) => [lift.slug, lift.e1rmKg]))
        const additions = library
            ? {
                  catalog: library.catalog,
                  inSession: [...context.exercises, ...context.otherExercises].map(({ exerciseId }) => exerciseId),
              }
            : undefined
        const messages: LlmMessage[] = [
            { role: 'user', content: buildPlanUserPrompt(context, options.extraInfo, library) },
            ...(options.thread ?? []),
        ]

        // The model is asked once to think again about a leap in load. If it insists,
        // the plan goes through: the athlete may have asked for it, and reviews it anyway.
        let challenged = false
        const parse = (text: string): ParsedPlan => {
            const plan = parsePlanResponse(text, expectedEntryIds, additions)
            if (!challenged) {
                challenged = true
                assertNoLoadLeap(plan, context)
            }

            return {
                ...plan,
                added: plan.added.map(({ exercise, sets }) => ({
                    exercise,
                    sets: withAddedLoads(sets, exercise.equipment, e1rmBySlug.get(exercise.slug) ?? null),
                })),
            }
        }

        return this.conversation.ask(
            config,
            { system: buildPlanSystem(library), messages, model: options.model },
            parse,
            () => new InvalidAiPlanResponseError(),
        )
    }
}

/** Rejects a set far beyond anything in the exercise's recent history. */
function assertNoLoadLeap(plan: ParsedPlan, context: SessionPlanContext): void {
    for (const { entryId, order, plannedWeightKg, plannedReps, rpe, rir } of plan.sets) {
        if (plannedWeightKg === null || plannedReps === null) continue
        const history = context.exercises.find((exercise) => exercise.entryId === entryId)?.history ?? []
        if (isLoadLeap(history, { weightKg: plannedWeightKg, reps: plannedReps, rpe, rir })) {
            throw new ModelAnswerRejection(
                `set ${order} of "${entryId}" (${plannedWeightKg} kg x ${plannedReps}) asks for far more than the ` +
                    'athlete has recently lifted; lower it unless they explicitly asked for it',
            )
        }
    }
}
