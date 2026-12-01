import { Logger } from '@nestjs/common'
import { CommandBus, EventsHandler, IEventHandler } from '@nestjs/cqrs'
import { MessageDeletedEvent } from '@/modules/messaging'
import { CloseReportsOfDeletedMessagesCommand } from '../../commands/close-reports-of-deleted-messages/close-reports-of-deleted-messages.command'

/**
 * A message deleted by someone other than its author, a moderator in its
 * channel (D-114): its open reports close. Its author deleting it closes
 * nothing. A failure is logged: the target stays open, for a moderator to handle.
 */
@EventsHandler(MessageDeletedEvent)
export class CloseReportsOfDeletedMessageHandler implements IEventHandler<MessageDeletedEvent> {
    private readonly logger = new Logger(CloseReportsOfDeletedMessageHandler.name)

    constructor(private readonly commandBus: CommandBus) {}

    async handle({ messageId, deletedById, authorId }: MessageDeletedEvent): Promise<void> {
        if (deletedById === authorId) return
        await this.commandBus
            .execute(new CloseReportsOfDeletedMessagesCommand([messageId], deletedById, 'channel'))
            .catch((error: unknown) =>
                this.logger.error(`Reports of deleted message ${messageId} not closed: ${String(error)}`)
            )
    }
}
