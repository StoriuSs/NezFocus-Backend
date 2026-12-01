import { CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import { NotificationsCreatedEvent } from '../../events/notifications-created.event'
import { Inbox } from '../../services/inbox'
import { notificationViews } from '../../services/notification-views'
import { AddReportItemsCommand } from './report-item.commands'

/**
 * A report item for each person named (D-112, D-113), unread: they name no
 * one, so no block stops them, and they count in the badge but not in the
 * tab title nor the browser (the client's rule, spec 06). None for one gone
 * for good meanwhile.
 */
@CommandHandler(AddReportItemsCommand)
export class AddReportItemsHandler extends Inbox implements ICommandHandler<AddReportItemsCommand> {
    async execute({ draft, userIds }: AddReportItemsCommand): Promise<void> {
        if (userIds.length === 0) return
        const records = await this.notifications.addReportItems(draft, userIds, new Date())
        if (records.length === 0) return
        const views = await notificationViews(this.viewSources, records)
        this.eventBus.publish(
            new NotificationsCreatedEvent(
                records.map((record, index) => ({ userId: record.userId, notification: views[index]! }))
            )
        )
    }
}

export const REPORT_ITEM_COMMAND_HANDLERS = [AddReportItemsHandler]
