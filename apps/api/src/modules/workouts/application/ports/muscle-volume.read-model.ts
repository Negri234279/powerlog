export interface MuscleVolumeRow {
    muscle: string
    /** Performed sets in the seven days before `before`. */
    last7Days: number
    /** Weekly average over the four weeks before those; null when there were none. */
    usualPerWeek: number | null
}

/**
 * Read-only port: how much a user has trained each muscle lately, against their
 * own habit. Sets count towards the exercise's primary muscle only.
 */
export abstract class MuscleVolumeReadModel {
    abstract forUser(filter: { userId: string; before: Date }): Promise<MuscleVolumeRow[]>
}
