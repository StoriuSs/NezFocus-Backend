/**
 * A message was deleted (REQ-MSG-05): its row stays for the replies to it,
 * not its place in the history. Who deleted it and who wrote it: a
 * moderator deleting someone else's closes its reports (D-114, D-264).
 */
export class MessageDeletedEvent {
    constructor(
        readonly messageId: string,
        readonly channelId: string,
        readonly deletedById: string,
        /** Null for a message whose author's account is gone. */
        readonly authorId: string | null
    ) {}
}
