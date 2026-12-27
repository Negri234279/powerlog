import { graphql } from '@/lib/graphql/__generated__'

/** The high-intensity technique of a set, the same wherever a set is read. */
export const SetTechniqueFieldsFragment = graphql(`
    fragment SetTechniqueFields on SetTechnique {
        kind
        segments {
            plannedWeightKg {
                min
                max
            }
            plannedReps {
                min
                max
            }
            restSeconds
            weightKg
            reps
        }
    }
`)

/** The same, as the AI proposes it: one number per target. */
export const AiDraftTechniqueFieldsFragment = graphql(`
    fragment AiDraftTechniqueFields on AiDraftTechnique {
        kind
        segments {
            plannedWeightKg
            loadPct
            plannedReps
            restSeconds
        }
    }
`)
