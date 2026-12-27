import type { AiGenerationMetrics } from '../../application/ports/ai-generation-metrics.port'
import type { AiProviderResolver } from '../../application/services/ai-provider-resolver.service'
import { type DesignedMesocycle, MesocycleDesigner } from '../../application/services/mesocycle-designer.service'
import type { DraftMesocycleExercise } from '../../domain/entities/ai-mesocycle-draft.entity'
import { InvalidAiMesocycleResponseError } from '../../domain/errors/ai-mesocycle.errors'
import type { EvalSuite } from '../shared/suite'
import { MESOCYCLE_CASES, type MesocycleCase } from './mesocycle-cases'
import { scoreMesocycle } from './score-mesocycle'

const NO_METRICS = { recordRuleWarning: () => undefined } as unknown as AiGenerationMetrics

function formatExercise({ name, sets }: DraftMesocycleExercise): string {
    const targets = sets.map((set) => {
        const intensity = set.rpe !== null ? `@${set.rpe}` : `RIR ${set.rir ?? '—'}`

        return `${set.plannedWeightKg ?? '—'}×${set.plannedReps ?? '—'} ${intensity}${set.technique ? ` + ${set.technique.kind}` : ''}`
    })

    return `${name}: ${targets.join(', ')}`
}

export const MESOCYCLES: EvalSuite<MesocycleCase, DesignedMesocycle> = {
    command: 'ai:eval:mesocycles',
    cases: MESOCYCLE_CASES,
    unusable: InvalidAiMesocycleResponseError,
    ask: ({ context, request }, conversation, config) =>
        new MesocycleDesigner(undefined as unknown as AiProviderResolver, conversation, NO_METRICS).design(
            config,
            context,
            request,
        ),
    score: (testCase, { proposal }) => scoreMesocycle(testCase, proposal),
    topLoads: ({ proposal }) => {
        const tops = new Map<string, number>()
        for (const { slug, sets } of proposal.days.flatMap((day) => day.exercises)) {
            const top = Math.max(0, ...sets.map((set) => set.plannedWeightKg ?? 0))
            if (top > 0) tops.set(slug, Math.max(tops.get(slug) ?? 0, top))
        }

        return tops
    },
    describe: (_testCase, { proposal: { days, progression } }) => [
        ...days.flatMap((day) => [
            `**Día ${day.dayOffset}: ${day.label ?? ''}**`,
            ...day.exercises.map(formatExercise),
        ]),
        `Progresión: ${progression.model}, +${progression.weeklyIntensityStepPct} %, +${progression.weeklySetIncrement} series, ` +
            `descargas ${progression.deloadWeeks.map((week) => week + 1).join(', ') || 'ninguna'}`,
    ],
}
