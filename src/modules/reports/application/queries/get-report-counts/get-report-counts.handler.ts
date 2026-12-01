import { Inject } from '@nestjs/common'
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs'
import { PERMISSION_CHECKER, PermissionCheckerPort } from '@/modules/permissions'
import { MEMBERSHIP, MembershipPort } from '@/modules/servers'
import { REPORT_REPOSITORY, ReportRepositoryPort } from '../../../domain'
import { viewerOf } from '../../services/report-access'
import { GetReportCountsQuery } from './get-report-counts.query'

/** The open things one sees in one server. */
export interface ReportCount {
    serverId: string
    open: number
}

/**
 * The chip by a server's name, the Badge of "Cài đặt server" and "Báo cáo"
 * (spec 04 S-SET-08 R3, D-260): per server where one receives reports and
 * sees at least one open thing, how many. Only servers with an open target
 * are counted, each through the viewer's own view of its channels.
 */
@QueryHandler(GetReportCountsQuery)
export class GetReportCountsHandler implements IQueryHandler<GetReportCountsQuery> {
    constructor(
        @Inject(REPORT_REPOSITORY) private readonly reports: ReportRepositoryPort,
        @Inject(PERMISSION_CHECKER) private readonly checker: PermissionCheckerPort,
        @Inject(MEMBERSHIP) private readonly membership: MembershipPort
    ) {}

    async execute({ userId }: GetReportCountsQuery): Promise<ReportCount[]> {
        const now = new Date()
        const servers = await this.reports.serversWithOpen(await this.membership.serverIdsOf(userId))
        const counts = await Promise.all(
            servers.map(async (serverId) => {
                const access = await this.checker.access(serverId, userId)
                const viewer = access && viewerOf(access, now)
                return { serverId, open: viewer ? await this.reports.countOpen(serverId, viewer) : 0 }
            })
        )
        return counts.filter((count) => count.open > 0)
    }
}
