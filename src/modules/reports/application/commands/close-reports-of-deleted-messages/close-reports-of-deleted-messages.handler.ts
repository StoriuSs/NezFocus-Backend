import { Inject } from '@nestjs/common'
import { CommandHandler, EventBus, ICommandHandler } from '@nestjs/cqrs'
import { NOTIFIER, NotifierPort } from '@/modules/notifications'
import { PERMISSION_CHECKER, PermissionCheckerPort } from '@/modules/permissions'
import { CHANNEL_DIRECTORY, ChannelDirectoryPort, MEMBERSHIP, MembershipPort } from '@/modules/servers'
import { REPORT_REPOSITORY, ReportRepositoryPort } from '../../../domain'
import { tellReviewed } from '../../services/tell-reviewed'
import { CloseReportsOfDeletedMessagesCommand } from './close-reports-of-deleted-messages.command'

/**
 * A moderator deleted reported messages outside the Reports page (D-114):
 * every open target of each closes with "delete_message", naming them (or
 * no one, for a ban's job from before), and its reporters hear it was
 * reviewed. Its author deleting it is not this: the event handlers send
 * only a moderator's. A target the Reports page claimed is not open, so its
 * own deletion closes nothing twice.
 */
@CommandHandler(CloseReportsOfDeletedMessagesCommand)
export class CloseReportsOfDeletedMessagesHandler implements ICommandHandler<CloseReportsOfDeletedMessagesCommand> {
    constructor(
        @Inject(REPORT_REPOSITORY) private readonly reports: ReportRepositoryPort,
        @Inject(PERMISSION_CHECKER) private readonly checker: PermissionCheckerPort,
        @Inject(MEMBERSHIP) private readonly membership: MembershipPort,
        @Inject(CHANNEL_DIRECTORY) private readonly channels: ChannelDirectoryPort,
        @Inject(NOTIFIER) private readonly notifier: NotifierPort,
        private readonly events: EventBus
    ) {}

    async execute({ messageIds, deletedById, via }: CloseReportsOfDeletedMessagesCommand): Promise<void> {
        if (messageIds.length === 0) return
        const closed = await this.reports.closeOfMessages(messageIds, deletedById, via, new Date())
        const sources = {
            checker: this.checker,
            membership: this.membership,
            channels: this.channels,
            notifier: this.notifier,
            events: this.events
        }
        for (const target of closed) await tellReviewed(sources, target, deletedById)
    }
}
