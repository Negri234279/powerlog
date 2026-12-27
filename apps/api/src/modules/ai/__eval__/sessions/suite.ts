import type { AiProviderResolver } from '../../application/services/ai-provider-resolver.service'
import { SetPrescriber } from '../../application/services/set-prescriber.service'
import type { PlanDraftSet } from '../../domain/entities/ai-plan-draft.entity'
import { InvalidAiPlanResponseError } from '../../domain/errors/ai-plan.errors'
import type { EvalSuite } from '../shared/suite'
import { scoreSessionPlan } from './score-session-plan'
import { SESSION_CASES, type SessionCase } from './session-cases'

function formatSet(set: PlanDraftSet): string {
    const intensity = set.rpe !== null ? ` @${set.rpe}` : set.rir !== null ? ` RIR ${set.rir}` : ''
    const technique = set.technique
        ? ` + ${set.technique.kind} ${set.technique.segments
              .map((segment) => `${segment.plannedWeightKg ?? '='}×${segment.plannedReps ?? '—'}`)
              .join(' → ')}`
        : ''

    return `${set.plannedWeightKg ?? '—'} kg × ${set.plannedReps ?? '—'}${intensity}${technique}`
}

export const SESSIONS: EvalSuite<SessionCase, { rationale: string; sets: PlanDraftSet[] }> = {
    command: 'ai:eval:sessions',
    cases: SESSION_CASES,
    unusable: InvalidAiPlanResponseError,
    ask: (testCase, conversation, config) =>
        new SetPrescriber(undefined as unknown as AiProviderResolver, conversation).prescribe(
            config,
            testCase.context,
            { extraInfo: testCase.extraInfo },
        ),
    score: (testCase, plan) => scoreSessionPlan(testCase, plan.sets),
    topLoads: ({ sets }) => {
        const tops = new Map<string, number>()
        for (const { entryId, plannedWeightKg } of sets) {
            if (plannedWeightKg) tops.set(entryId, Math.max(tops.get(entryId) ?? 0, plannedWeightKg))
        }

        return tops
    },
    describe: (testCase, plan) =>
        testCase.context.exercises.flatMap((exercise) => [
            `**${exercise.name}**`,
            ...plan.sets.filter((set) => set.entryId === exercise.entryId).map(formatSet),
        ]),
}
