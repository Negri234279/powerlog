/** The ways to push a set past its normal end. All share one shape: the set as
 *  always, followed by extra segments. */
export const SET_TECHNIQUES = ['dropset', 'rest_pause', 'myo_reps', 'cluster', 'partials', 'forced_reps'] as const

export type SetTechniqueKind = (typeof SET_TECHNIQUES)[number]

export const MAX_SEGMENTS = 10
export const MAX_SEGMENT_REST_SECONDS = 600
