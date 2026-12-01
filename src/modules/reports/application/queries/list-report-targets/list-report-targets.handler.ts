import { Inject } from '@nestjs/common'
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs'
import { REPORTED_MESSAGES, ReportedMessagesPort } from '@/modules/messaging'
import { PERMISSION_CHECKER, PermissionCheckerPort } from '@/modules/permissions'
import { USER_DIRECTORY, UserDirectoryPort } from '@/modules/users'
import {
    REPORT_REPOSITORY,
    ReportForbiddenError,
    ReportRepositoryPort,
    ReportTargetNotFoundError
} from '../../../domain'
import { viewerOf } from '../../services/report-access'
import { ReportTargetView, reportTargetViews } from '../../services/report-views'
import { ListReportTargetsQuery, OPEN_PAGE_SIZE } from './list-report-targets.query'

/** One list of a server's reports: `hasMore` for the open queue, `total` for the closed pages. */
export interface ReportTargetPage {
    items: ReportTargetView[]
    hasMore: boolean
    total: number | null
}

/**
 * The Reports page's two tabs (spec 04 S-SET-08, D-260): what the viewer
 * receives (MANAGE_MESSAGES) of the server, never about themselves, a
 * message's only when they view its channel (D-112). Not a member:
 * NOT_FOUND; a member who receives none: FORBIDDEN.
 */
@QueryHandler(ListReportTargetsQuery)
export class ListReportTargetsHandler implements IQueryHandler<ListReportTargetsQuery> {
    constructor(
        @Inject(REPORT_REPOSITORY) private readonly reports: ReportRepositoryPort,
        @Inject(PERMISSION_CHECKER) private readonly checker: PermissionCheckerPort,
        @Inject(REPORTED_MESSAGES) private readonly messages: ReportedMessagesPort,
        @Inject(USER_DIRECTORY) private readonly users: UserDirectoryPort
    ) {}

    async execute({ viewerId, serverId, list }: ListReportTargetsQuery): Promise<ReportTargetPage> {
        const now = new Date()
        const access = await this.checker.access(serverId, viewerId)
        if (!access) throw new ReportTargetNotFoundError(`server ${serverId}`)
        const viewer = viewerOf(access, now)
        if (!viewer) throw new ReportForbiddenError()
        const sources = { checker: this.checker, messages: this.messages, users: this.users }

        if (list.status === 'open') {
            const page = await this.reports.openPage(serverId, viewer, list.afterId, OPEN_PAGE_SIZE)
            return {
                items: await reportTargetViews(sources, access, page.items, now),
                hasMore: page.more,
                total: null
            }
        }
        const page = await this.reports.closedPage(serverId, viewer, list.page, list.limit)
        return {
            items: await reportTargetViews(sources, access, page.items, now),
            hasMore: list.page * list.limit < page.total,
            total: page.total
        }
    }
}
