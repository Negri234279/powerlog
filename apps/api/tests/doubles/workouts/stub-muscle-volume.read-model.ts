import {
    MuscleVolumeReadModel,
    type MuscleVolumeRow,
} from '../../../src/modules/workouts/application/ports/muscle-volume.read-model'

/** Returns canned rows and records the filter it was asked with. */
export class StubMuscleVolumeReadModel extends MuscleVolumeReadModel {
    lastFilter?: { userId: string; before: Date }

    constructor(private readonly rows: MuscleVolumeRow[] = []) {
        super()
    }

    async forUser(filter: { userId: string; before: Date }): Promise<MuscleVolumeRow[]> {
        this.lastFilter = filter

        return this.rows
    }
}
