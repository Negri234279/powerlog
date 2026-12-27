import { Field, Float, Int, ObjectType } from '@nestjs/graphql'

import { FloatRangeType, IntRangeType } from './range.type'

/** A drop, mini-set or block after the main one. Weights are kg. */
@ObjectType('SetSegment')
export class SetSegmentType {
    @Field(() => FloatRangeType, { nullable: true, description: 'Null = same as the main weight.' })
    plannedWeightKg?: FloatRangeType | null

    @Field(() => IntRangeType, { nullable: true })
    plannedReps?: IntRangeType | null

    @Field(() => Int, { nullable: true, description: 'Pause before this segment, in seconds.' })
    restSeconds?: number | null

    @Field(() => Float, { nullable: true, description: 'Performed. Null = same as the main weight.' })
    weightKg?: number | null

    @Field(() => Int, { nullable: true, description: 'Performed; null while not done.' })
    reps?: number | null
}

/** The high-intensity technique of a set; the set itself is its main segment. */
@ObjectType('SetTechnique')
export class SetTechniqueType {
    @Field(() => String, { description: 'dropset | rest_pause | myo_reps | cluster | partials | forced_reps' })
    kind!: string

    @Field(() => [SetSegmentType])
    segments!: SetSegmentType[]
}
