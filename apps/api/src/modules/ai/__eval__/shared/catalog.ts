import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { CatalogExercise } from '../../../../shared/contracts/mesocycle-design-context'

/** The app's seeded catalog, `slug | name | category | equipment | muscle`. */
export const CATALOG: CatalogExercise[] = readFileSync(join(__dirname, 'catalog.txt'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => {
        const [slug = '', name = '', category = '', equipment = '', primaryMuscle = ''] = line.split(' | ')

        return { exerciseId: slug, slug, name, category, equipment, primaryMuscle }
    })
