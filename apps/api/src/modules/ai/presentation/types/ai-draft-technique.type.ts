import { Field, Float, Int, ObjectType } from '@nestjs/graphql'

/** A proposed drop, mini-set or block after the main one. Weights are kg. */
@ObjectType('AiDraftSegment')
export class AiDraftSegmentType {
    @Field(() => Float, { nullable: true, description: 'Null = same as the main weight, unless `loadPct` is given.' })
    plannedWeightKg!: number | null

    @Field(() => Float, {
        nullable: true,
        description: 'Mesocycles only: % of the main load. The weight is null while the main one is.',
    })
    loadPct?: number | null

    @Field(() => Int, { nullable: true })
    plannedReps!: number | null

    @Field(() => Int, { nullable: true, description: 'Pause before this segment, in seconds.' })
    restSeconds!: number | null
}

/** The high-intensity technique the model proposes for a set. */
@ObjectType('AiDraftTechnique')
export class AiDraftTechniqueType {
    @Field(() => String, { description: 'dropset | rest_pause | myo_reps | cluster | partials | forced_reps' })
    kind!: string

    @Field(() => [AiDraftSegmentType])
    segments!: AiDraftSegmentType[]
}
