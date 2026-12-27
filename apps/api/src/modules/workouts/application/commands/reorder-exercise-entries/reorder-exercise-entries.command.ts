export class ReorderExerciseEntriesCommand {
    constructor(
        public readonly userId: string,
        public readonly sessionId: string,
        /** Every entry id of the session, in the wanted order. */
        public readonly entryIds: readonly string[],
    ) {}
}
