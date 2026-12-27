import { describe, expect, it } from 'vitest'

import { CATALOG_IDS, MesocycleDesignContextMother } from '../../../../../tests/mothers/ai'
import { ModelAnswerRejection } from './model-answer'
import { parsePlanResponse } from './plan-response.parser'

const EXPECTED = ['entry-1', 'entry-2']

const set = (overrides: Record<string, unknown> = {}) => ({
    weightKg: 102.5,
    reps: 5,
    rpe: 8,
    rir: null,
    note: 'top set',
    ...overrides,
})

const answer = (exercises: unknown[], rationale = 'Progressed the top set.') => JSON.stringify({ rationale, exercises })

const bothExercises = (firstSets: unknown[] = [set()], secondSets: unknown[] = [set({ weightKg: 60 })]) => [
    { entryId: 'entry-1', sets: firstSets },
    { entryId: 'entry-2', sets: secondSets },
]

describe('parsePlanResponse', () => {
    it('parses a plan, assigning set positions by array order', () => {
        const plan = parsePlanResponse(
            answer(bothExercises([set(), set({ weightKg: 90, rpe: null, rir: 2, note: 'back-off' })])),
            EXPECTED,
        )

        expect(plan.rationale).toBe('Progressed the top set.')
        expect(plan.sets).toEqual([
            {
                entryId: 'entry-1',
                order: 1,
                plannedWeightKg: 102.5,
                plannedReps: 5,
                rpe: 8,
                rir: null,
                notes: 'top set',
                technique: null,
            },
            {
                entryId: 'entry-1',
                order: 2,
                plannedWeightKg: 90,
                plannedReps: 5,
                rpe: null,
                rir: 2,
                notes: 'back-off',
                technique: null,
            },
            {
                entryId: 'entry-2',
                order: 1,
                plannedWeightKg: 60,
                plannedReps: 5,
                rpe: 8,
                rir: null,
                notes: 'top set',
                technique: null,
            },
        ])
    })

    it('lets the model own the set count — the point of the whole shape', () => {
        const fourSets = [set(), set(), set(), set()]

        const plan = parsePlanResponse(answer(bothExercises(fourSets)), EXPECTED)

        expect(plan.sets.filter((planned) => planned.entryId === 'entry-1')).toHaveLength(4)
    })

    it('digs the JSON out of a code fence, because models add them', () => {
        const wrapped = '```json\n' + answer(bothExercises()) + '\n```'

        expect(parsePlanResponse(wrapped, EXPECTED).sets).toHaveLength(2)
    })

    it('digs the JSON out from behind a sentence of prose', () => {
        const chatty = `Sure! Here is the plan:\n${answer(bothExercises())}`

        expect(parsePlanResponse(chatty, EXPECTED).sets).toHaveLength(2)
    })

    it('accepts 0 kg as bodyweight, also as the last drop of a weighted set', () => {
        const technique = { kind: 'dropset', segments: [{ weightKg: 0, reps: 6, restSeconds: null }] }

        const plan = parsePlanResponse(
            answer(bothExercises([set({ weightKg: 0 }), set({ weightKg: 10, technique })])),
            EXPECTED,
        )

        expect(plan.sets[0]?.plannedWeightKg).toBe(0)
        expect(plan.sets[1]?.technique?.segments[0]?.plannedWeightKg).toBe(0)
    })

    it('treats omitted optional fields as null', () => {
        const sparse = bothExercises([{ weightKg: 100 }])

        expect(parsePlanResponse(answer(sparse), EXPECTED).sets[0]).toEqual({
            entryId: 'entry-1',
            order: 1,
            plannedWeightKg: 100,
            plannedReps: null,
            rpe: null,
            rir: null,
            notes: null,
            technique: null,
        })
    })

    it('rejects an answer with no JSON at all', () => {
        expect(() => parsePlanResponse('I cannot help with that.', EXPECTED)).toThrow(ModelAnswerRejection)
    })

    it('rejects malformed JSON', () => {
        expect(() => parsePlanResponse('{ "rationale": "x", "exercises": [ }', EXPECTED)).toThrow(ModelAnswerRejection)
    })

    it('rejects a hallucinated entry id — the safety check that matters', () => {
        const rogue = [...bothExercises(), { entryId: 'entry-99', sets: [set()] }]

        expect(() => parsePlanResponse(answer(rogue), EXPECTED)).toThrow(/not one of the given entryId values/)
    })

    it('rejects an exercise programmed twice', () => {
        const doubled = [...bothExercises(), { entryId: 'entry-1', sets: [set()] }]

        expect(() => parsePlanResponse(answer(doubled), EXPECTED)).toThrow(/programmed twice/)
    })

    it('rejects a plan that leaves an exercise unprogrammed', () => {
        expect(() => parsePlanResponse(answer([{ entryId: 'entry-1', sets: [set()] }]), EXPECTED)).toThrow(
            /unprogrammed/,
        )
    })

    it('rejects an exercise with no sets, or an absurd number of them', () => {
        expect(() => parsePlanResponse(answer(bothExercises([])), EXPECTED)).toThrow(ModelAnswerRejection)

        const looping = Array.from({ length: 9 }, () => set())
        expect(() => parsePlanResponse(answer(bothExercises(looping)), EXPECTED)).toThrow(ModelAnswerRejection)
    })

    it('rejects a set carrying both an rpe and an rir', () => {
        expect(() => parsePlanResponse(answer(bothExercises([set({ rir: 2 })])), EXPECTED)).toThrow(
            /both an rpe and an rir/,
        )
    })

    it('rejects values outside the ranges a human could lift', () => {
        expect(() => parsePlanResponse(answer(bothExercises([set({ weightKg: 5000 })])), EXPECTED)).toThrow(
            ModelAnswerRejection,
        )
        expect(() => parsePlanResponse(answer(bothExercises([set({ rpe: 42 })])), EXPECTED)).toThrow(
            ModelAnswerRejection,
        )
    })

    it('rejects a missing rationale', () => {
        expect(() => parsePlanResponse(JSON.stringify({ exercises: bothExercises() }), EXPECTED)).toThrow(
            ModelAnswerRejection,
        )
    })

    it('explains what was wrong, so the retry can tell the model', () => {
        const rogue = [...bothExercises(), { entryId: 'nope', sets: [set()] }]

        expect(() => parsePlanResponse(answer(rogue), EXPECTED)).toThrow(
            expect.objectContaining({ message: expect.stringContaining('"nope"') }),
        )
    })

    describe('high-intensity techniques', () => {
        const withTechnique = (technique: unknown, main: Record<string, unknown> = {}) =>
            parsePlanResponse(answer(bothExercises([set({ weightKg: 100, technique, ...main })])), EXPECTED).sets[0]
                ?.technique
        const drops = (...weights: (number | null)[]) => ({
            kind: 'dropset',
            segments: weights.map((weightKg) => ({ weightKg, reps: 8, restSeconds: 0 })),
        })

        it('takes the segments, reading a zero pause as none', () => {
            expect(withTechnique(drops(80, 60))).toEqual({
                kind: 'dropset',
                segments: [
                    { plannedWeightKg: 80, plannedReps: 8, restSeconds: null },
                    { plannedWeightKg: 60, plannedReps: 8, restSeconds: null },
                ],
            })
        })

        it('lets a pause technique leave the weight out: it is the main one', () => {
            const technique = withTechnique({ kind: 'rest_pause', segments: [{ reps: 3, restSeconds: 15 }] })

            expect(technique?.segments).toEqual([{ plannedWeightKg: null, plannedReps: 3, restSeconds: 15 }])
        })

        it.each([
            ['an unknown technique', { kind: 'giant_set', segments: [{ reps: 5 }] }],
            ['no segments', { kind: 'dropset', segments: [] }],
            ['a segment without reps', { kind: 'rest_pause', segments: [{ restSeconds: 15 }] }],
            ['a drop that does not get lighter', drops(80, 80)],
            ['a first drop as heavy as the main set', drops(100)],
            ['a drop without weight', drops(null)],
        ])('rejects %s', (_case, technique) => {
            expect(() => withTechnique(technique)).toThrow(ModelAnswerRejection)
        })

        it('accepts drops without weights when the main set has none either', () => {
            expect(withTechnique(drops(null), { weightKg: null })?.kind).toBe('dropset')
        })
    })

    describe('exercises it adds', () => {
        const { catalog } = MesocycleDesignContextMother.create()
        const scope = { catalog, inSession: [CATALOG_IDS.squat] }
        const adding = (...slugs: string[]) =>
            JSON.stringify({
                rationale: 'Added.',
                exercises: bothExercises(),
                added: slugs.map((slug) => ({ slug, sets: [set()] })),
            })

        it('matches them to the catalog by slug', () => {
            const plan = parsePlanResponse(adding('bench-press'), EXPECTED, scope)

            expect(plan.added).toMatchObject([
                { exercise: { exerciseId: CATALOG_IDS.bench }, sets: [{ order: 1, plannedReps: 5 }] },
            ])
        })

        it.each([
            ['a slug it made up', adding('landmine-press'), scope, /not a slug from the catalog/],
            ['one the session already has', adding('low-bar-squat'), scope, /already in the session/],
            ['the same one twice', adding('bench-press', 'bench-press'), scope, /added twice/],
            ['any, when nobody asked', adding('bench-press'), undefined, /nobody asked/],
        ])('rejects %s', (_, text, additions, reason) => {
            expect(() => parsePlanResponse(text, EXPECTED, additions)).toThrow(reason)
        })

        it('can be the whole plan, but the plan cannot be empty', () => {
            const only = JSON.stringify({ rationale: 'x', added: [{ slug: 'bench-press', sets: [set()] }] })

            expect(parsePlanResponse(only, [], scope).added).toHaveLength(1)
            expect(() => parsePlanResponse(answer([]), [], scope)).toThrow(/no exercises/)
        })
    })
})
