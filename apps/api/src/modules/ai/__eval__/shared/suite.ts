import type { AiConversation } from '../../application/services/ai-conversation.service'
import type { AiProviderConfigAggregate } from '../../domain/entities/ai-provider-config.entity'
import type { PlanScore } from './score'

/** One invented athlete. No real user data goes in here. */
export interface EvalCase {
    name: string
    /** What the case is testing, for whoever reads the report. */
    why: string
    /**
     * Kept out of the default run. Only looked at to confirm an improvement found
     * on the others: tuning against these would make them worthless.
     */
    reserved?: boolean
}

/** One planner to measure: its cases, how to ask it, and how to judge what it says. */
export interface EvalSuite<C extends EvalCase, P extends { rationale: string }> {
    /** The package script that runs it. */
    command: string
    cases: readonly C[]
    /** Goes through the app's own service, so any change there is what gets measured. */
    ask(testCase: C, conversation: AiConversation, config: AiProviderConfigAggregate): Promise<P>
    /** The error the service ends with when no answer was usable. */
    unusable: new () => Error
    score(testCase: C, plan: P): PlanScore
    /** The heaviest weight of each exercise, to see how much it moves between runs. */
    topLoads(plan: P): Map<string, number>
    /** The plan in Markdown, one line each, for the side-by-side report. */
    describe(testCase: C, plan: P): string[]
}
