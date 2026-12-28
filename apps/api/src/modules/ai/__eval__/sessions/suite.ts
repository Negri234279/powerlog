import type { AiProviderResolver } from '../../application/services/ai-provider-resolver.service'
import { SetPrescriber } from '../../application/services/set-prescriber.service'
import type { ParsedPlan, UnplacedSet } from '../../application/services/plan-response.parser'
import { InvalidAiPlanResponseError } from '../../domain/errors/ai-plan.errors'
import { CATALOG } from '../shared/catalog'
import type { EvalSuite } from '../shared/suite'
import { scoreSessionPlan } from './score-session-plan'
import { SESSION_CASES, type SessionCase, TODAY } from './session-cases'

function formatSet(set: UnplacedSet): string {
    const intensity = set.rpe !== null ? ` @${set.rpe}` : set.rir !== null ? ` RIR ${set.rir}` : ''
    const technique = set.technique
        ? ` + ${set.technique.kind} ${set.technique.segments
              .map((segment) => `${segment.plannedWeightKg ?? '='}×${segment.plannedReps ?? '—'}`)
              .join(' → ')}`
        : ''

    return `${set.plannedWeightKg ?? '—'} kg × ${set.plannedReps ?? '—'}${intensity}${technique}`
}

/** Runs saved before exercises could be added have no `added`. */
type EvaluatedPlan = Pick<ParsedPlan, 'rationale' | 'sets'> & Partial<Pick<ParsedPlan, 'added'>>

export const SESSIONS: EvalSuite<SessionCase, EvaluatedPlan> = {
    command: 'ai:eval:sessions',
    cases: SESSION_CASES,
    unusable: InvalidAiPlanResponseError,
    ask: (testCase, conversation, config) =>
        new SetPrescriber(undefined as unknown as AiProviderResolver, conversation).prescribe(
            config,
            testCase.context,
            {
                extraInfo: testCase.extraInfo,
                // As in the app: the catalog goes along only when the athlete wrote something.
                library: testCase.extraInfo
                    ? { catalog: CATALOG, strength: testCase.strength ?? [], muscleVolume: [], today: TODAY }
                    : null,
            },
        ),
    score: (testCase, plan) => scoreSessionPlan(testCase, plan.sets, plan.added),
    topLoads: ({ sets }) => {
        const tops = new Map<string, number>()
        for (const { entryId, plannedWeightKg } of sets) {
            if (plannedWeightKg) tops.set(entryId, Math.max(tops.get(entryId) ?? 0, plannedWeightKg))
        }

        return tops
    },
    describe: (testCase, plan) => [
        ...testCase.context.exercises.flatMap((exercise) => [
            `**${exercise.name}**`,
            ...plan.sets.filter((set) => set.entryId === exercise.entryId).map(formatSet),
        ]),
        ...(plan.added ?? []).flatMap(({ exercise, sets }) => [
            `**${exercise.name}** (añadido)`,
            ...sets.map(formatSet),
        ]),
    ],
}
