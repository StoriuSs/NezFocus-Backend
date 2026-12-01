/** Messages of one channel deleted together, one batch of a ban's (D-181): as each deleted alone (REQ-MSG-05). */
export class MessagesBulkDeletedEvent {
    constructor(
        readonly channelId: string,
        readonly ids: string[],
        /** Who banned, which closes the reports of these messages (D-114); null for a job queued before it was kept. */
        readonly bannedById: string | null = null
    ) {}
}
