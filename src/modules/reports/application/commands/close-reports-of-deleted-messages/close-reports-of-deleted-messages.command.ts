import { ResolvedVia } from '../../../domain'

/**
 * Close the open reports of these messages, deleted by `deletedById` (D-114):
 * in their channel, or with the recent messages of a ban.
 */
export class CloseReportsOfDeletedMessagesCommand {
    constructor(
        readonly messageIds: string[],
        /** Null for a ban whose job was queued before it said who banned. */
        readonly deletedById: string | null,
        readonly via: Exclude<ResolvedVia, 'report'>
    ) {}
}
