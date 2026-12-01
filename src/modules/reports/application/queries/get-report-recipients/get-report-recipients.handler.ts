import { Inject } from '@nestjs/common'
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs'
import { REPORTED_MESSAGES, ReportedMessagesPort } from '@/modules/messaging'
import { PERMISSION_CHECKER, PermissionCheckerPort } from '@/modules/permissions'
import { CHANNEL_DIRECTORY, ChannelDirectoryPort, MEMBERSHIP, MembershipPort } from '@/modules/servers'
import { USER_DIRECTORY, UserDirectoryPort } from '@/modules/users'
import { receiversOf } from '../../services/report-access'
import { reportedThing } from '../../services/reported-thing'
import { GetReportRecipientsQuery } from './get-report-recipients.query'

/**
 * Whether a report of this would reach anyone (D-113): the dialog opens on
 * "Chưa có ai nhận báo cáo này" when not. The same checks as reporting it,
 * so what may not be reported answers as `POST /reports` would; never who.
 */
@QueryHandler(GetReportRecipientsQuery)
export class GetReportRecipientsHandler implements IQueryHandler<GetReportRecipientsQuery> {
    constructor(
        @Inject(PERMISSION_CHECKER) private readonly checker: PermissionCheckerPort,
        @Inject(MEMBERSHIP) private readonly membership: MembershipPort,
        @Inject(CHANNEL_DIRECTORY) private readonly channels: ChannelDirectoryPort,
        @Inject(REPORTED_MESSAGES) private readonly messages: ReportedMessagesPort,
        @Inject(USER_DIRECTORY) private readonly users: UserDirectoryPort
    ) {}

    async execute({ reporterId, about }: GetReportRecipientsQuery): Promise<{ hasRecipient: boolean }> {
        const now = new Date()
        const thing = await reportedThing(
            { checker: this.checker, channels: this.channels, messages: this.messages, users: this.users },
            reporterId,
            about,
            now
        )
        const receivers = await receiversOf(
            { checker: this.checker, membership: this.membership },
            thing.serverId,
            thing.server,
            thing.place,
            now
        )
        return { hasRecipient: receivers.length > 0 }
    }
}
