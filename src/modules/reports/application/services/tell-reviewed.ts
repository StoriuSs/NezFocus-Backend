import { Logger } from '@nestjs/common'
import { EventBus } from '@nestjs/cqrs'
import { NotifierPort } from '@/modules/notifications'
import { PermissionCheckerPort } from '@/modules/permissions'
import { ChannelDirectoryPort, MembershipPort } from '@/modules/servers'
import { ReportSnapshot, ReportTargetKind } from '../../domain'
import { ReportsChangedEvent } from '../events/reports-changed.event'
import { receiversOf } from './report-access'

/** What telling about a closed target reads and writes. */
export interface TellSources {
    checker: PermissionCheckerPort
    membership: MembershipPort
    channels: ChannelDirectoryPort
    notifier: NotifierPort
    events: EventBus
}

/** A target just closed, as much as telling about it needs. */
export interface ClosedPlace {
    serverId: string
    kind: ReportTargetKind
    userId: string
    channelId: string | null
    snapshot: ReportSnapshot
    reporterIds: string[]
}

/** The name the reported person showed when reported: what "về tin nhắn của Khánh" says. */
export function reportedName(snapshot: ReportSnapshot): string | null {
    const person = snapshot.kind === 'message' ? snapshot.author : snapshot.person
    return person.displayName ?? person.username
}

const logger = new Logger('ReportsTold')

/**
 * After a target closed (D-112, D-114): each of its reporters still in the
 * server gets a `report_reviewed` item, naming neither what was done nor by
 * whom; then every receiver of its reports and `alsoTell` (who handled it)
 * hear `report.changed`, read through the view of the server of `askerId`,
 * or of a reporter still in it. A
 * failure is logged: the target stays closed.
 */
export async function tellReviewed(
    sources: TellSources,
    closed: ClosedPlace,
    askerId: string | null,
    alsoTell: string[] = []
): Promise<void> {
    const { checker, membership, channels, notifier, events } = sources
    try {
        const still = await membership.membersAmong(closed.serverId, [...new Set(closed.reporterIds)])
        if (still.length > 0) {
            const names = await channels.namesOf([closed.serverId], [])
            await notifier.reportReviewed(
                {
                    serverId: closed.serverId,
                    serverName: names.servers.get(closed.serverId) ?? '',
                    channelId: closed.kind === 'message' ? closed.channelId : null,
                    target: closed.kind,
                    personName: reportedName(closed.snapshot)
                },
                still
            )
        }
    } catch (error) {
        logger.error(`No report_reviewed items for a target in server ${closed.serverId}: ${String(error)}`)
    }
    try {
        // Any member's view of the server will do: who acted, else a reporter still in it (a ban's old job names no one).
        let access = null
        for (const userId of [askerId, ...closed.reporterIds]) {
            if (!userId) continue
            access = await checker.access(closed.serverId, userId)
            if (access) break
        }
        const receivers = access
            ? await receiversOf(
                  { checker, membership },
                  closed.serverId,
                  access.server,
                  { userId: closed.userId, channelId: closed.channelId },
                  new Date()
              )
            : []
        events.publish(
            new ReportsChangedEvent(closed.serverId, [...receivers.map((receiver) => receiver.userId), ...alsoTell])
        )
    } catch (error) {
        logger.error(`No report.changed for a target in server ${closed.serverId}: ${String(error)}`)
    }
}
