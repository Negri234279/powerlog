import type { PrescribedTechnique } from '../../../../shared/contracts/prescribed-technique'
import type { AddedExercise } from '../../../../shared/contracts/session-plan-applier'
import type { AiPlanDraftAggregate } from '../../domain/entities/ai-plan-draft.entity'

export interface AiPlanDraftSetView {
    entryId: string
    order: number
    plannedWeightKg: number | null
    plannedReps: number | null
    rpe: number | null
    rir: number | null
    notes: string | null
    technique: PrescribedTechnique | null
}

export interface AiPlanDraftMessageView {
    id: string
    role: string
    content: string
    createdAt: Date
}

export interface AiPlanDraftView {
    id: string
    sessionId: string
    /** The single exercise programmed; null → the whole session. */
    entryId: string | null
    provider: string
    model: string
    status: string
    sets: AiPlanDraftSetView[]
    addedExercises: AddedExercise[]
    messages: AiPlanDraftMessageView[]
    /** The resolved draft this one continues, if any. */
    parentDraftId: string | null
    createdAt: Date
    updatedAt: Date
}

export function toAiPlanDraftView(draft: AiPlanDraftAggregate): AiPlanDraftView {
    return {
        id: draft.id,
        sessionId: draft.sessionId,
        entryId: draft.entryId,
        provider: draft.provider.value,
        model: draft.model,
        status: draft.status.value,
        sets: draft.sets.map((set) => ({ ...set })),
        addedExercises: draft.addedExercises.map((exercise) => ({ ...exercise })),
        messages: draft.messages.map((message) => ({
            id: message.id,
            role: message.role,
            content: message.content,
            createdAt: message.createdAt,
        })),
        parentDraftId: draft.parentDraftId,
        createdAt: draft.createdAt,
        updatedAt: draft.updatedAt,
    }
}
