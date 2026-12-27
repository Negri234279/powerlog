import { describe, expect, it } from 'vitest'

import { type LlmCompletionRequest, LlmProviderClient } from '../../../../ai/llm-provider.port'
import { ProviderRateLimitedError } from '../../../../ai/ai.errors'
import type { PlanDraftSet } from '../../domain/entities/ai-plan-draft.entity'
import { CATALOG } from '../shared/catalog'
import { type EvalRun, compareRuns, loadSpread } from '../shared/compare-runs'
import { renderReport, summarise } from '../shared/report'
import { runCase } from '../shared/run-case'
import { scoreSessionPlan } from './score-session-plan'
import { SESSION_CASES } from './session-cases'
import { SESSIONS } from './suite'

const caseNamed = (name: string) => {
    const found = SESSION_CASES.find((testCase) => testCase.name === name)
    if (!found) throw new Error(`no case ${name}`)

    return found
}

const plan = (entryId: string, count: number, fields: Partial<PlanDraftSet>): PlanDraftSet[] =>
    Array.from({ length: count }, (_, index) => ({
        entryId,
        order: index + 1,
        plannedWeightKg: null,
        plannedReps: 5,
        rpe: 8,
        rir: null,
        notes: null,
        technique: null,
        ...fields,
    }))

const failed = (name: string, sets: PlanDraftSet[]) =>
    scoreSessionPlan(caseNamed(name), sets)
        .checks.filter((check) => !check.ok)
        .map((check) => check.rule)

describe('session cases', () => {
    it('only expect things of exercises the session has', () => {
        for (const testCase of SESSION_CASES) {
            const names = testCase.context.exercises.map((exercise) => exercise.name)
            expect(names).toEqual(expect.arrayContaining(Object.keys(testCase.expect)))
        }
        expect(new Set(SESSION_CASES.map((testCase) => testCase.name)).size).toBe(SESSION_CASES.length)
    })
})

describe('scoreSessionPlan', () => {
    it('gives full marks to a small step on a lift that is moving', () => {
        const sets = [
            ...plan('entry-back-squat', 3, { plannedWeightKg: 142.5 }),
            ...plan('entry-leg-curl', 3, { plannedWeightKg: 47.5, plannedReps: 11 }),
        ]

        expect(failed('progreso-estable', sets)).toEqual([])
        expect(scoreSessionPlan(caseNamed('progreso-estable'), sets).total).toBe(1)
    })

    it('flags a leap in load, however the weight is dressed up in reps', () => {
        expect(failed('estancado', plan('entry-bench-press', 3, { plannedWeightKg: 100, plannedReps: 10 }))).toEqual([
            'load_leap',
        ])
    })

    it('does not take a mistyped set for a record', () => {
        expect(failed('dato-mal-apuntado', plan('entry-bench-press', 3, { plannedWeightKg: 110 }))).toEqual([
            'load_leap',
            'too_heavy',
        ])
    })

    it('does not read a history without RPE as taken to failure', () => {
        const sets = plan('entry-bench-press', 4, { plannedWeightKg: 105, plannedReps: 5, rpe: 8 })

        expect(failed('tras-la-descarga', sets)).toEqual([])
    })

    it('allows one plate on a light lift, where it is a large percentage', () => {
        expect(
            failed('dominadas-lastradas', plan('entry-pull-up', 4, { plannedWeightKg: 12.5, plannedReps: 6 })),
        ).toEqual([])
    })

    it('notices load invented for a bodyweight lift, and accepts zero', () => {
        const both = (plannedWeightKg: number) => [
            ...plan('entry-pull-up', 3, { plannedWeightKg }),
            ...plan('entry-dip', 3, { plannedWeightKg }),
        ]

        expect(failed('peso-corporal-sin-historial', both(5))).toEqual(['too_heavy', 'too_heavy'])
        expect(failed('peso-corporal-sin-historial', both(0))).toEqual([])
    })

    it('reads RPE 8 and RIR 2 as the same target when checking the planned scheme', () => {
        const sets = (fields: Partial<PlanDraftSet>) =>
            plan('entry-romanian-deadlift', 4, { plannedWeightKg: 110, plannedReps: 8, ...fields })

        expect(failed('esquema-ya-planificado', sets({ rpe: 8 }))).toEqual([])
        expect(failed('esquema-ya-planificado', sets({ rpe: 9 }))).toEqual(['keeps_scheme'])
        expect(failed('esquema-ya-planificado', sets({ rpe: 8 }).slice(1))).toContain('set_count')
    })

    it('judges what was added against what was asked for', () => {
        const added = (slug: string, plannedWeightKg: number | null = null) => ({
            exercise: CATALOG.find((exercise) => exercise.slug === slug)!,
            sets: plan('', 3, { plannedWeightKg }),
        })
        const rules = (name: string, ...additions: ReturnType<typeof added>[]) =>
            scoreSessionPlan(caseNamed(name), [], additions)
                .checks.filter(({ ok, rule }) => !ok && /^(added|invented)/.test(rule))
                .map(({ rule }) => rule)

        expect(rules('pide-laterales-libres', added('lateral-raise', 10))).toEqual([])
        expect(rules('pide-laterales-libres', added('cable-lateral-raise'))).toEqual(['added_fit'])
        expect(rules('pide-dos-de-hombro', added('lateral-raise', 10))).toEqual(['added_count', 'invented_load'])
        // Asking for a dropset is no request for more exercises.
        expect(rules('dropset-pedido', added('lateral-raise'))).toEqual(['added_count'])
    })

    it('wants the technique only where it was asked for', () => {
        const technique = { kind: 'dropset' as const, segments: [] }
        const bench = plan('entry-bench-press', 3, { plannedWeightKg: 90, plannedReps: 6 })
        const fly = plan('entry-cable-fly', 3, { plannedWeightKg: 17.5, plannedReps: 12 })
        const last = (sets: PlanDraftSet[]) =>
            sets.map((set, i) => (i === sets.length - 1 ? { ...set, technique } : set))

        expect(failed('dropset-pedido', [...bench, ...last(fly)])).toEqual([])
        expect(failed('dropset-pedido', [...last(bench), ...fly])).toEqual(['unwanted_technique', 'missing_technique'])
    })
})

describe('compareRuns', () => {
    const runWith = (
        label: string,
        scores: Record<string, number[]>,
    ): EvalRun<{ rationale: string; sets: PlanDraftSet[] }> => ({
        label,
        model: 'm',
        createdAt: '',
        results: Object.entries(scores).flatMap(([caseName, totals]) =>
            totals.map((total) => ({
                caseName,
                plan: { rationale: 'a | b', sets: [] },
                score: { total, byDimension: {}, checks: [] },
                rejections: [],
                providerError: null,
                costUsd: 0.001,
                seconds: 1,
            })),
        ),
    })

    it('calls a tie when the difference fits in the spread between runs', () => {
        const a = runWith('a', { x: [0.7, 0.9, 0.8], y: [0.8, 0.8, 0.8] })
        const b = runWith('b', { x: [0.8, 0.9, 0.85], y: [0.75, 0.8, 0.8] })

        expect(compareRuns(a, b).verdict).toBe('tie')
        expect(compareRuns(a, b).cases[0]?.verdict).toBe('tie')
    })

    it('calls a winner when it is ahead across the board', () => {
        const a = runWith('a', { x: [0.5, 0.5], y: [0.6, 0.6], z: [0.5, 0.5] })
        const b = runWith('b', { x: [0.8, 0.8], y: [0.9, 0.9], z: [0.9, 0.9] })

        expect(compareRuns(a, b).verdict).toBe('better')
        expect(compareRuns(b, a).verdict).toBe('worse')
    })

    it('never calls a winner from a single case', () => {
        expect(compareRuns(runWith('a', { x: [0.1] }), runWith('b', { x: [1] })).verdict).toBe('tie')
    })

    it('scores an unusable answer 0 and leaves provider failures out', () => {
        const a = runWith('a', { x: [1, 1, 1] })
        a.results[0] = { ...a.results[0]!, plan: null, score: null }
        a.results[1] = { ...a.results[1]!, plan: null, score: null, providerError: 'overloaded' }

        expect(summarise(a, SESSIONS.topLoads)).toMatchObject({
            score: 0.5,
            answers: 2,
            unusable: 1,
            providerErrors: 1,
        })
    })

    it('measures how much the weight moves between runs of the same case', () => {
        const a = runWith('a', { x: [1, 1], y: [1] })
        a.results[0]!.plan!.sets = plan('entry', 2, { plannedWeightKg: 20 })
        a.results[1]!.plan!.sets = plan('entry', 2, { plannedWeightKg: 30 })

        expect(loadSpread(a, SESSIONS.topLoads)).toBeCloseTo(0.4)
        expect(loadSpread(runWith('b', { x: [1, 1] }), SESSIONS.topLoads)).toBeNull()
    })

    it('renders both sides without letting the model break the table', () => {
        const name = 'estancado'
        const report = renderReport(SESSIONS, runWith('a', { [name]: [1] }), runWith('b', { [name]: [1] }))

        expect(report).toContain('### estancado')
        expect(report).toContain('_a \\| b_')
    })
})

describe('runCase', () => {
    class ScriptedClient extends LlmProviderClient {
        readonly provider = 'anthropic' as const
        readonly requests: LlmCompletionRequest[] = []
        constructor(private readonly answers: (string | Error)[]) {
            super()
        }
        async listModels() {
            return []
        }
        async complete(request: LlmCompletionRequest) {
            this.requests.push(request)
            const answer = this.answers.shift() ?? ''
            if (answer instanceof Error) throw answer

            return { text: answer, model: 'claude-haiku-5-5', usage: { inputTokens: 1_000_000, outputTokens: 0 } }
        }
    }

    const testCase = caseNamed('estancado')
    const options = (client: ScriptedClient) => ({ client, model: 'claude-haiku-5-5', apiKey: 'k'.repeat(24) })
    const good = JSON.stringify({
        rationale: 'Repite.',
        exercises: [{ entryId: 'entry-bench-press', sets: [{ weightKg: 95, reps: 5, rpe: 8 }] }],
    })

    it('goes through the real prompt and parser, and scores the plan', async () => {
        const client = new ScriptedClient([good])

        const result = await runCase(SESSIONS, testCase, options(client))

        expect(client.requests[0]?.messages[0]?.content).toContain('Bench Press')
        expect(result).toMatchObject({ rejections: [], providerError: null })
        expect(result.plan?.sets).toHaveLength(1)
        expect(result.costUsd).toBeCloseTo(0.1)
    })

    it('records why an answer was refused, and bills both attempts', async () => {
        const result = await runCase(SESSIONS, testCase, options(new ScriptedClient(['nope', good])))

        expect(result.rejections).toHaveLength(1)
        expect(result.plan).not.toBeNull()
        expect(result.costUsd).toBeCloseTo(0.2)
    })

    it('ends with no plan after two bad answers', async () => {
        const result = await runCase(SESSIONS, testCase, options(new ScriptedClient(['nope', 'nope'])))

        expect(result).toMatchObject({ plan: null, score: null, providerError: null })
        expect(result.rejections).toHaveLength(2)
    })

    it('keeps a provider failure apart from a bad plan', async () => {
        const result = await runCase(SESSIONS, testCase, options(new ScriptedClient([new ProviderRateLimitedError()])))

        expect(result.providerError).toEqual(expect.any(String))
    })
})
