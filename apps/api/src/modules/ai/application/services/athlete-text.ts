import type { AthleteStrength, CatalogExercise } from '../../../../shared/contracts/mesocycle-design-context'
import type { MuscleVolumeContext } from '../../../../shared/contracts/session-plan-context'

const DAY_MS = 86_400_000

/** `slug | name | category | equipment | primary muscle`, one lift per line. */
export function serialiseCatalog(catalog: readonly CatalogExercise[]): string {
    return catalog
        .map(
            (exercise) =>
                `${exercise.slug} | ${exercise.name} | ${exercise.category} | ${exercise.equipment} | ${exercise.primaryMuscle}`,
        )
        .join('\n')
}

export function serialiseVolume(muscleVolume: readonly MuscleVolumeContext[]): string {
    if (muscleVolume.length === 0) return 'No sets in the last five weeks.'

    return muscleVolume
        .map(
            ({ muscle, usualPerWeek, last7Days }) =>
                `${muscle} | usual ${usualPerWeek ?? last7Days} | last 7 days ${last7Days}`,
        )
        .join('\n')
}

export function serialiseStrength(strength: readonly AthleteStrength[], today: Date): string {
    if (strength.length === 0) return 'None on record — this athlete has no logged training.'

    return strength
        .map(
            (lift) =>
                `${lift.slug} | e1RM ${lift.e1rmKg} kg | last trained ${Math.max(0, Math.round((today.getTime() - lift.lastTrainedAt.getTime()) / DAY_MS))} days ago`,
        )
        .join('\n')
}
