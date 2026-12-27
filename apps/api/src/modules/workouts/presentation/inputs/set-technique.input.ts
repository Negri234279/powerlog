import { Field, Float, InputType, Int } from '@nestjs/graphql'
import { z } from 'zod'

import {
    MAX_SEGMENT_REST_SECONDS,
    MAX_SEGMENTS,
    SET_TECHNIQUES,
    type SetTechniqueKind,
} from '../../../../shared/set-technique'
import { RANGE_DESCRIPTION, rangeText } from './range-input'

const KIND_DESCRIPTION = SET_TECHNIQUES.join(' | ')

@InputType()
export class PerformedSegmentInput {
    @Field(() => Float, { nullable: true, description: 'Performed weight; null = same as the main one.' })
    weight?: number | null

    @Field(() => Int, { nullable: true, description: 'Performed reps.' })
    reps?: number | null
}

@InputType()
export class SetSegmentInput extends PerformedSegmentInput {
    @Field(() => String, { nullable: true, description: `Null = same as the main weight. ${RANGE_DESCRIPTION}` })
    plannedWeight?: string | null

    @Field(() => String, { nullable: true, description: RANGE_DESCRIPTION })
    plannedReps?: string | null

    @Field(() => Int, { nullable: true, description: 'Pause before this segment, in seconds.' })
    restSeconds?: number | null
}

@InputType({ description: 'Weights in the unit of the set. Templates and mesocycles ignore the performed values.' })
export class SetTechniqueInput {
    @Field(() => String, { description: KIND_DESCRIPTION })
    kind!: SetTechniqueKind

    @Field(() => [SetSegmentInput])
    segments!: SetSegmentInput[]
}

@InputType()
export class PerformedTechniqueInput {
    @Field(() => String, { description: `${KIND_DESCRIPTION}. Ignored when the set was planned with one.` })
    kind!: SetTechniqueKind

    @Field(() => [PerformedSegmentInput], { description: 'In order; matched by position to the planned ones.' })
    segments!: PerformedSegmentInput[]
}

const performed = {
    weight: z.number().nonnegative().nullable().optional(),
    reps: z.number().int().nullable().optional(),
}
const kind = z.enum(SET_TECHNIQUES)

export const setTechniqueSchema = z
    .object({
        kind,
        segments: z
            .array(
                z.object({
                    ...performed,
                    plannedWeight: rangeText,
                    plannedReps: rangeText,
                    restSeconds: z.number().int().min(0).max(MAX_SEGMENT_REST_SECONDS).nullable().optional(),
                }),
            )
            .max(MAX_SEGMENTS),
    })
    .nullable()
    .optional()

export const performedTechniqueSchema = z
    .object({ kind, segments: z.array(z.object(performed)).max(MAX_SEGMENTS) })
    .optional()
