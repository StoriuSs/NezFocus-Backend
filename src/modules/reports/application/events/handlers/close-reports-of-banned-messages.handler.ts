import { Logger } from '@nestjs/common'
import { CommandBus, EventsHandler, IEventHandler } from '@nestjs/cqrs'
import { MessagesBulkDeletedEvent } from '@/modules/messaging'
import { CloseReportsOfDeletedMessagesCommand } from '../../commands/close-reports-of-deleted-messages/close-reports-of-deleted-messages.command'

/**
 * A ban's recent messages deleted (D-114, fixed 31/10/2026): the open
 * reports of those messages close as if deleted in the channel ("đã xóa
 * tin khi cấm"). The ban itself closes nothing else. A failure is logged.
 */
@EventsHandler(MessagesBulkDeletedEvent)
export class CloseReportsOfBannedMessagesHandler implements IEventHandler<MessagesBulkDeletedEvent> {
    private readonly logger = new Logger(CloseReportsOfBannedMessagesHandler.name)

    constructor(private readonly commandBus: CommandBus) {}

    async handle({ channelId, ids, bannedById }: MessagesBulkDeletedEvent): Promise<void> {
        await this.commandBus
            .execute(new CloseReportsOfDeletedMessagesCommand(ids, bannedById, 'ban'))
            .catch((error: unknown) =>
                this.logger.error(`Reports of messages a ban deleted in ${channelId} not closed: ${String(error)}`)
            )
    }
}
