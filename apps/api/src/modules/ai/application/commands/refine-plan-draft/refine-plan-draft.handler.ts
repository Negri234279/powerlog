import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs'

import type { LlmMessage } from '../../../../../ai/llm-provider.port'
import { MesocycleDesignContextReader } from '../../../../../shared/contracts/mesocycle-design-context'
import { SessionPlanContextReader } from '../../../../../shared/contracts/session-plan-context'
import { AiPlanDraftNotFoundError, SessionNotProgrammableError } from '../../../domain/errors/ai-plan.errors'
import { AiPlanDraftRepository } from '../../../domain/repositories/ai-plan-draft.repository'
import { Clock } from '../../ports/clock.port'
import { IdGenerator } from '../../ports/id-generator.port'
import { canBeProgrammed, toDraftPlan } from '../../services/draft-plan'
import { buildRefinePrompt, SESSION_PLAN_PROMPT_VERSION } from '../../services/plan-prompt.service'
import { SetPrescriber } from '../../services/set-prescriber.service'
import { type AiPlanDraftView, toAiPlanDraftView } from '../../views/ai-plan-draft.view'
import { RefinePlanDraftCommand } from './refine-plan-draft.command'

/**
 * A revision is a fresh proposal for the same session, informed by everything
 * said so far. The whole transcript is replayed to the model, and the athlete's
 * new request carries the current proposal with it — the draft was never written
 * to the session, so the context alone would show the model empty targets.
 */
@CommandHandler(RefinePlanDraftCommand)
export class RefinePlanDraftHandler implements ICommandHandler<RefinePlanDraftCommand, AiPlanDraftView> {
    constructor(
        private readonly drafts: AiPlanDraftRepository,
        private readonly context: SessionPlanContextReader,
        private readonly library: MesocycleDesignContextReader,
        private readonly prescriber: SetPrescriber,
        private readonly clock: Clock,
        private readonly ids: IdGenerator,
    ) {}

    async execute(command: RefinePlanDraftCommand): Promise<AiPlanDraftView> {
        const draft = await this.drafts.findById(command.draftId)
        if (!draft || draft.userId !== command.userId) throw new AiPlanDraftNotFoundError()

        // The draft's own provider, and its own model below — a refinement stays on
        // the model that produced it, rather than a default the user may have changed.
        const config = await this.prescriber.resolveConfigForProvider(command.userId, draft.provider.value)

        // The same scope the draft was made with: a draft for one exercise must be
        // revised against that exercise alone, or the model is handed sets it never
        // proposed and the answer fails validation.
        const context = await this.context.read(command.userId, draft.sessionId, draft.entryId ?? undefined)
        if (!canBeProgrammed(context, { entryId: draft.entryId, hasRequest: true })) {
            throw new SessionNotProgrammableError()
        }

        const library = await this.library.read(command.userId, context.ownerId)
        const slugs = new Map(library.catalog.map(({ exerciseId, slug }) => [exerciseId, slug]))
        const added = draft.addedExercises.flatMap((exercise) => {
            const slug = slugs.get(exercise.exerciseId)

            return slug ? [{ ...exercise, slug }] : []
        })

        const thread: LlmMessage[] = [
            ...draft.messages.map((message) => ({ role: message.role, content: message.content })),
            { role: 'user' as const, content: buildRefinePrompt(command.message, draft.sets, added) },
        ]

        const parsed = await this.prescriber.prescribe(config, context, { thread, model: draft.model, library })
        const now = this.clock.now()

        // Recorded only once the model answered: a failed call leaves no trace of
        // a request that was never acted on.
        draft.addMessage({ id: this.ids.uuid(), role: 'user', content: command.message }, now)
        draft.revise(
            toDraftPlan(parsed, this.ids),
            {
                rationaleId: this.ids.uuid(),
                rationale: parsed.rationale,
                promptVersion: SESSION_PLAN_PROMPT_VERSION,
            },
            now,
        )

        await this.drafts.save(draft)

        return toAiPlanDraftView(draft)
    }
}
