import type { PrescribedSegment, PrescribedTechnique } from '../../../../shared/contracts/prescribed-technique'
import {
    AiDraftThreadExhaustedError,
    AiMesocycleDraftNotOpenError,
    InvalidMesocycleDraftProposalError,
} from '../errors/ai-mesocycle.errors'
import { assertIntensityIsUnambiguous } from '../plan-intensity'
import type { AiProviderVO } from '../value-objects/ai-provider.vo'
import { PlanDraftStatusVO } from '../value-objects/plan-draft-status.vo'
import { AiPlanMessageEntity, type PlanMessageRole } from './ai-plan-message.entity'

/**
 * Structural ceilings on a proposed week. They are invariants of the aggregate
 * *and* the bounds the response parser rejects a model answer against — one
 * source of truth, so a jailbroken answer and a corrupted row fail the same way.
 */
export const MESOCYCLE_DRAFT_LIMITS = {
    weeks: { min: 1, max: 52 },
    daysPerWeek: { min: 1, max: 7 },
    exercisesPerDay: { min: 1, max: 12 },
    setsPerExercise: { min: 1, max: 10 },
    /** Turns in the refinement thread: the athlete's requests and the model's answers. */
    messages: 20,
} as const

/** Its weight is derived: `loadPct` of the main set, so it follows the progression. */
export interface DraftMesocycleSegment extends PrescribedSegment {
    /** % of the main set's load; null = same load. */
    loadPct: number | null
}

/** A programmed set of the template week. Targets only — nothing performed yet. */
export interface DraftMesocycleSet {
    /** 1-based position within the exercise. */
    order: number
    plannedWeightKg: number | null
    plannedReps: number | null
    rpe: number | null
    rir: number | null
    notes: string | null
    /** Absent in drafts stored before the AI could program techniques. */
    technique?: PrescribedTechnique<DraftMesocycleSegment> | null
}

/**
 * One exercise of a training day. `slug` and `name` are carried alongside the
 * `exerciseId` the parser resolved them to: the client renders them without a
 * second round-trip, and a draft stays readable if the catalog is ever renamed.
 */
export interface DraftMesocycleExercise {
    exerciseId: string
    slug: string
    name: string
    notes: string | null
    sets: DraftMesocycleSet[]
}

/** A training day, placed in the week by its 0–6 offset from the week start. */
export interface DraftMesocycleDay {
    dayOffset: number
    label: string | null
    exercises: DraftMesocycleExercise[]
}

/** How the block is periodised across its weeks (IA.7). */
export type ProgressionModel = 'linear_percent' | 'double_progression' | 'rpe_ramp'

/**
 * The declarative progression the model chooses; the backend expands it into the
 * block's microcycles rather than asking the model to write every week out. A
 * neutral progression (`DEFAULT_PROGRESSION`) reproduces the pre-IA.7 behaviour:
 * the template week repeated unchanged.
 */
export interface MesocycleProgression {
    model: ProgressionModel
    /** % the working load climbs each non-deload week (over the template load). */
    weeklyIntensityStepPct: number
    /** Sets added per non-deload week to the main lifts (0 = no accumulation). */
    weeklySetIncrement: number
    /** 0-based week indices that are deloads. Never the first week. */
    deloadWeeks: number[]
    /** Volume multiplier applied on a deload week (0 < factor ≤ 1). */
    deloadFactor: number
}

/** The block repeated unchanged: what a legacy draft (no progression) becomes. */
export const DEFAULT_PROGRESSION: MesocycleProgression = {
    model: 'linear_percent',
    weeklyIntensityStepPct: 0,
    weeklySetIncrement: 0,
    deloadWeeks: [],
    deloadFactor: 1,
}

/** One expanded week of the block — the template after the progression is applied. */
export interface DraftMicrocycle {
    /** 0-based position in the block. */
    index: number
    isDeload: boolean
    days: DraftMesocycleDay[]
}

/**
 * What the model proposes, expanded by the backend. `days` is the template week
 * the model designed (identical to `microcycles[0].days`); it is kept alongside
 * the expansion so a refinement revises the week the model actually wrote, while
 * `microcycles` is what the client renders — no more client-side replication.
 */
export interface MesocycleDraftProposal {
    name: string
    days: DraftMesocycleDay[]
    progression: MesocycleProgression
    microcycles: DraftMicrocycle[]
}

export interface AiMesocycleDraftProps {
    id: string
    userId: string
    /**
     * Who will train the block. Null → the owner designed it for themselves; set →
     * a coach designed it for that athlete, off THEIR strength. Kept on the draft
     * so a proposal built for one athlete can never be seeded into another's block.
     */
    athleteId: string | null
    provider: AiProviderVO
    model: string
    status: PlanDraftStatusVO
    /** How many weeks the athlete asked for; the template is replicated to fill them. */
    weeks: number
    /** The 0–6 offsets the athlete asked to train on. The proposal must use exactly these. */
    trainingDays: number[]
    goal: string | null
    proposal: MesocycleDraftProposal
    messages: AiPlanMessageEntity[]
    /**
     * The resolved draft this one was forked from, if any. Provenance only — the
     * fork stands on its own, so nothing about it reads through the parent.
     */
    parentDraftId: string | null
    /**
     * The block this draft became. Null until it is taken into the builder and
     * actually created — accepting alone does not create anything, so the id is
     * only knowable later.
     */
    mesocycleId: string | null
    /** Which instructions produced the current week. Null for drafts from before this was kept. */
    promptVersion: number | null
    createdAt: Date
    updatedAt: Date
}

/**
 * `AiMesocycleDraftAggregate` — a proposed training block, not a fact. It holds
 * one **template week** the model designed plus the conversation that produced
 * it, and nothing about it reaches the workouts module until the athlete takes
 * it: the client seeds the mesocycle builder with it, replicates the week to
 * `weeks` microcycles, and creates the mesocycle through the ordinary
 * `createMesocycle` mutation.
 *
 * Aggregate root without domain events (nothing consumes them), so it does not
 * extend `AggregateRoot` — same call as `AiPlanDraftAggregate`.
 *
 * `accepted` and `discarded` are terminal, and a user has at most one open draft
 * at a time (enforced by a partial unique index).
 */
export class AiMesocycleDraftAggregate {
    private constructor(private readonly props: AiMesocycleDraftProps) {}

    static create(input: {
        id: string
        userId: string
        /** Set when a coach designs for one of their athletes. */
        athleteId?: string | null
        provider: AiProviderVO
        model: string
        weeks: number
        trainingDays: number[]
        goal?: string | null
        proposal: MesocycleDraftProposal
        /** The model's rationale for this first proposal. */
        rationale: string
        rationaleId: string
        /** The athlete's free-text request, if they wrote one. */
        request?: { id: string; content: string } | null
        /** Set when this draft continues a resolved one. */
        parentDraftId?: string | null
        promptVersion: number | null
        now: Date
    }): AiMesocycleDraftAggregate {
        assertWeeksInRange(input.weeks)
        assertProposalIsUsable(input.proposal, input.trainingDays, input.weeks)

        const request = input.request
            ? [
                  AiPlanMessageEntity.create({
                      id: input.request.id,
                      role: 'user' as const,
                      content: input.request.content,
                      createdAt: input.now,
                  }),
              ]
            : []

        return new AiMesocycleDraftAggregate({
            id: input.id,
            userId: input.userId,
            athleteId: input.athleteId ?? null,
            provider: input.provider,
            model: input.model,
            status: PlanDraftStatusVO.open(),
            weeks: input.weeks,
            trainingDays: input.trainingDays,
            goal: input.goal ?? null,
            proposal: input.proposal,
            // The athlete's request comes first, so the thread reads as the
            // conversation it was.
            messages: [
                ...request,
                AiPlanMessageEntity.create({
                    id: input.rationaleId,
                    role: 'assistant',
                    content: input.rationale,
                    createdAt: input.now,
                }),
            ],
            parentDraftId: input.parentDraftId ?? null,
            mesocycleId: null,
            promptVersion: input.promptVersion,
            createdAt: input.now,
            updatedAt: input.now,
        })
    }

    /**
     * Continue a conversation that was already resolved. The proposed week and the
     * athlete's structured request (weeks, training days, goal) are carried over,
     * and the model's reasoning behind the week opens the new thread — but the
     * thread starts fresh rather than being copied. That is deliberate: threads are
     * capped at `MESOCYCLE_DRAFT_LIMITS.messages`, so copying a long conversation
     * would hand the athlete a fork with no room left to say anything.
     */
    static fork(input: {
        id: string
        source: AiMesocycleDraftAggregate
        /** The caller's current provider — a fork may well run on a different model. */
        provider: AiProviderVO
        model: string
        rationaleId: string
        now: Date
    }): AiMesocycleDraftAggregate {
        const source = input.source

        return AiMesocycleDraftAggregate.create({
            id: input.id,
            userId: source.userId,
            athleteId: source.athleteId,
            provider: input.provider,
            model: input.model,
            weeks: source.weeks,
            trainingDays: [...source.trainingDays],
            goal: source.goal,
            proposal: source.proposal,
            rationale: source.lastRationale,
            rationaleId: input.rationaleId,
            parentDraftId: source.id,
            // The week is the source's until someone asks for a change.
            promptVersion: source.promptVersion,
            now: input.now,
        })
    }

    /**
     * The model's reasoning behind the current week — the last thing it said.
     * Every draft is born with one, so there is always an answer.
     */
    private get lastRationale(): string {
        const assistant = [...this.props.messages].reverse().find((message) => message.role === 'assistant')

        return assistant?.content ?? ''
    }

    static rehydrate(props: AiMesocycleDraftProps): AiMesocycleDraftAggregate {
        // `proposal` comes back from a jsonb column, which Postgres does not
        // shape-check. A draft written before IA.7 has no progression/microcycles;
        // normalise it to the neutral progression (the template repeated) so old
        // drafts keep working. The invariants are then re-asserted, not trusted.
        const proposal = normaliseLegacyProposal(props.proposal, props.weeks)
        assertProposalIsUsable(proposal, props.trainingDays, props.weeks)

        return new AiMesocycleDraftAggregate({ ...props, proposal })
    }

    /**
     * Can this draft take another round of refinement? Asked before the model is
     * called, so a spent thread costs the athlete nothing: a refinement adds two
     * turns, their request and the model's answer.
     */
    requireRefinable(): void {
        this.requireOpen()
        if (this.props.messages.length + 2 > MESOCYCLE_DRAFT_LIMITS.messages) throw new AiDraftThreadExhaustedError()
    }

    /** Record what the athlete asked for, before the model answers it. */
    addMessage(input: { id: string; role: PlanMessageRole; content: string }, now: Date): void {
        this.requireOpen()
        if (this.props.messages.length >= MESOCYCLE_DRAFT_LIMITS.messages) throw new AiDraftThreadExhaustedError()

        this.props.messages.push(AiPlanMessageEntity.create({ ...input, createdAt: now }))
        this.props.updatedAt = now
    }

    /**
     * Replace the proposal with a revised one, and record its rationale. A
     * revision may rewrite the training entirely, but not the week's shape: the
     * days were the athlete's structured request, not the model's suggestion.
     */
    revise(
        proposal: MesocycleDraftProposal,
        input: { rationaleId: string; rationale: string; promptVersion: number },
        now: Date,
    ): void {
        this.requireOpen()
        assertProposalIsUsable(proposal, this.props.trainingDays, this.props.weeks)

        this.props.proposal = proposal
        this.props.promptVersion = input.promptVersion
        this.props.messages.push(
            AiPlanMessageEntity.create({
                id: input.rationaleId,
                role: 'assistant',
                content: input.rationale,
                createdAt: now,
            }),
        )
        this.props.updatedAt = now
    }

    /**
     * The athlete took the proposal into the builder. Nothing is written to the
     * workouts module here — the draft is simply resolved, which frees the one
     * open slot so the next generation starts from a clean thread.
     */
    accept(now: Date): void {
        this.requireOpen()

        this.props.status = PlanDraftStatusVO.create('accepted')
        this.props.updatedAt = now
    }

    /**
     * Record the block this draft became. Write-once and status-agnostic: the
     * builder may create the block before or after the draft is accepted, and a
     * second creation from the same draft must not rewrite history.
     */
    linkMesocycle(mesocycleId: string, now: Date): void {
        if (this.props.mesocycleId !== null) return

        this.props.mesocycleId = mesocycleId
        this.props.updatedAt = now
    }

    discard(now: Date): void {
        this.requireOpen()

        this.props.status = PlanDraftStatusVO.create('discarded')
        this.props.updatedAt = now
    }

    private requireOpen(): void {
        if (!this.props.status.isOpen) throw new AiMesocycleDraftNotOpenError()
    }

    get id(): string {
        return this.props.id
    }
    get userId(): string {
        return this.props.userId
    }

    /** The athlete the block was designed for, or null when it is the owner's own. */
    get athleteId(): string | null {
        return this.props.athleteId
    }
    get provider(): AiProviderVO {
        return this.props.provider
    }
    get model(): string {
        return this.props.model
    }
    get status(): PlanDraftStatusVO {
        return this.props.status
    }
    get weeks(): number {
        return this.props.weeks
    }
    get trainingDays(): readonly number[] {
        return this.props.trainingDays
    }
    get goal(): string | null {
        return this.props.goal
    }
    get proposal(): MesocycleDraftProposal {
        return this.props.proposal
    }
    get messages(): readonly AiPlanMessageEntity[] {
        return this.props.messages
    }
    get parentDraftId(): string | null {
        return this.props.parentDraftId
    }
    get mesocycleId(): string | null {
        return this.props.mesocycleId
    }
    get promptVersion(): number | null {
        return this.props.promptVersion
    }
    get createdAt(): Date {
        return this.props.createdAt
    }
    get updatedAt(): Date {
        return this.props.updatedAt
    }
}

function assertWeeksInRange(weeks: number): void {
    const { min, max } = MESOCYCLE_DRAFT_LIMITS.weeks
    if (!Number.isInteger(weeks) || weeks < min || weeks > max) {
        throw new InvalidMesocycleDraftProposalError(`a block runs for ${min}–${max} weeks, not ${weeks}`)
    }
}

/**
 * A proposal is a training week or it is nothing. Every bound here is one the
 * model cannot talk its way past: a day the athlete did not ask to train, a day
 * programmed twice, an exercise with no sets, a set claiming both an RPE and an
 * RIR. What survives is a structure the mesocycle builder can render.
 *
 * The week trains exactly `trainingDays` — no more, no fewer. Those offsets came
 * from a structured, zod-validated field, never from the free-text prompt, so
 * text smuggled into the prompt cannot reshape the block it is asked to design.
 */
function assertProposalIsUsable(
    proposal: MesocycleDraftProposal,
    trainingDays: readonly number[],
    weeks: number,
): void {
    if (proposal.name.trim() === '') throw new InvalidMesocycleDraftProposalError('it has no name')

    assertWeekIsUsable(proposal.days, trainingDays)
    assertProgressionIsUsable(proposal.progression, weeks)

    if (proposal.microcycles.length === 0) throw new InvalidMesocycleDraftProposalError('the block has no microcycles')
    // Every microcycle is the template's shape after progression: same days.
    for (const microcycle of proposal.microcycles) assertWeekIsUsable(microcycle.days, trainingDays)
}

/** A single week trains exactly `trainingDays`, within the structural bounds. */
function assertWeekIsUsable(days: readonly DraftMesocycleDay[], trainingDays: readonly number[]): void {
    const { daysPerWeek, exercisesPerDay, setsPerExercise } = MESOCYCLE_DRAFT_LIMITS

    assertCount(days.length, daysPerWeek, 'training days in the week')

    const requested = new Set(trainingDays)
    const seen = new Set<number>()
    for (const day of days) {
        if (!requested.has(day.dayOffset)) {
            throw new InvalidMesocycleDraftProposalError(`day ${day.dayOffset} is not one of the days asked for`)
        }
        if (seen.has(day.dayOffset)) {
            throw new InvalidMesocycleDraftProposalError(`day ${day.dayOffset} is programmed twice`)
        }
        seen.add(day.dayOffset)

        assertCount(day.exercises.length, exercisesPerDay, `exercises on day ${day.dayOffset}`)
        for (const exercise of day.exercises) {
            assertCount(exercise.sets.length, setsPerExercise, `sets of "${exercise.slug}"`)
        }
    }

    const unprogrammed = trainingDays.filter((dayOffset) => !seen.has(dayOffset))
    if (unprogrammed.length > 0) {
        throw new InvalidMesocycleDraftProposalError(`${unprogrammed.length} of the requested days were left empty`)
    }

    assertIntensityIsUnambiguous(days.flatMap((day) => day.exercises.flatMap((exercise) => exercise.sets)))
}

/**
 * Structural invariants of a progression — the ones a corrupted row or a
 * jailbroken answer must not slip past. The training-quality rules (a long block
 * needs a deload, the last week must not exceed the athlete's e1RM) live in the
 * programming rules, where they are handed back to the model to fix.
 */
function assertProgressionIsUsable(progression: MesocycleProgression, weeks: number): void {
    if (progression.weeklyIntensityStepPct < 0) {
        throw new InvalidMesocycleDraftProposalError('the weekly intensity step cannot be negative')
    }
    if (!Number.isInteger(progression.weeklySetIncrement) || progression.weeklySetIncrement < 0) {
        throw new InvalidMesocycleDraftProposalError('the weekly set increment must be a non-negative integer')
    }
    if (progression.deloadFactor <= 0 || progression.deloadFactor > 1) {
        throw new InvalidMesocycleDraftProposalError('the deload factor must be between 0 and 1')
    }

    const seen = new Set<number>()
    for (const week of progression.deloadWeeks) {
        if (!Number.isInteger(week) || week < 0 || week >= weeks) {
            throw new InvalidMesocycleDraftProposalError(`deload week ${week} is outside the block's ${weeks} weeks`)
        }
        if (week === 0) throw new InvalidMesocycleDraftProposalError('the first week cannot be a deload')
        if (seen.has(week)) throw new InvalidMesocycleDraftProposalError(`deload week ${week} is listed twice`)
        seen.add(week)
    }
}

/**
 * Bring a possibly-legacy proposal to the IA.7 shape. A draft written before IA.7
 * has `days` but no `progression`/`microcycles`; treat it as the neutral
 * progression — the template week repeated `weeks` times, unchanged.
 */
function normaliseLegacyProposal(proposal: MesocycleDraftProposal, weeks: number): MesocycleDraftProposal {
    if (proposal.microcycles?.length && proposal.progression) return proposal

    const microcycles: DraftMicrocycle[] = Array.from({ length: weeks }, (_, index) => ({
        index,
        isDeload: false,
        days: cloneDays(proposal.days),
    }))

    return { name: proposal.name, days: proposal.days, progression: DEFAULT_PROGRESSION, microcycles }
}

/** Deep-copy a week's days, so cloned microcycles never share nested references. */
function cloneDays(days: readonly DraftMesocycleDay[]): DraftMesocycleDay[] {
    return days.map((day) => ({
        ...day,
        exercises: day.exercises.map((exercise) => ({
            ...exercise,
            sets: exercise.sets.map((set) => ({ ...set })),
        })),
    }))
}

function assertCount(count: number, bounds: { min: number; max: number }, what: string): void {
    if (count < bounds.min || count > bounds.max) {
        throw new InvalidMesocycleDraftProposalError(`${what}: expected ${bounds.min}–${bounds.max}, got ${count}`)
    }
}
