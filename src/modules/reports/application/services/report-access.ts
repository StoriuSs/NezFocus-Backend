import {
    AccessMember,
    AccessServer,
    channelPermissions,
    channelViewers,
    Permission,
    PermissionCheckerPort,
    serverPermissions,
    ServerAccess
} from '@/modules/permissions'
import { MembershipPort } from '@/modules/servers'
import { ReportViewer, sees, TargetPlace } from '../../domain'

/*
 * Who receives a server's reports and what of them each sees (REQ-SAFE-01,
 * D-112, D-113, D-264): the owner, ADMINISTRATOR and whoever holds a role
 * with MANAGE_MESSAGES; never a report about themselves; a message's only
 * when they view its channel. A timeout does not change it: it ends, and
 * one timed out still views every channel they did (appendix B).
 */

/** What the checks here read: who may do what, and who is in which server. */
export interface ReportAccessSources {
    checker: PermissionCheckerPort
    membership: MembershipPort
}

/** The member as if not timed out: receiving reports is about their roles, not a timeout (D-264). */
const untimed = (member: AccessMember): AccessMember => ({ ...member, timeoutUntil: null })

/** Whether the member receives the server's reports (D-112). */
export function receivesReports(server: AccessServer, member: AccessMember, now: Date): boolean {
    return (serverPermissions(server, untimed(member), now) & Permission.MANAGE_MESSAGES) !== 0n
}

/** The member as a viewer of the server's reports, with the channels they view; null if they receive none. */
export function viewerOf({ server, member }: ServerAccess, now: Date): ReportViewer | null {
    if (!receivesReports(server, member, now)) return null
    const channelIds = server.channels
        .filter(
            (channel) => (channelPermissions(server, untimed(member), channel, now) & Permission.VIEW_CHANNEL) !== 0n
        )
        .map((channel) => channel.id)
    return { userId: member.userId, channelIds }
}

/** Whether the member may handle reports now: MANAGE_MESSAGES and not timed out (D-264). */
export function handlesReports({ server, member }: ServerAccess, now: Date): boolean {
    return (serverPermissions(server, member, now) & Permission.MANAGE_MESSAGES) !== 0n
}

/**
 * Those who receive a report of this place in the server, as viewers: who
 * receives reports there and sees it (D-112). Empty: no one, the report is
 * refused (D-113). One read for the members, then each one's access, which
 * the permission cache answers.
 */
export async function receiversOf(
    { checker, membership }: ReportAccessSources,
    serverId: string,
    server: AccessServer,
    place: TargetPlace,
    now: Date
): Promise<ReportViewer[]> {
    const everyone = server.roles.find((role) => role.isEveryone)
    const managing = Permission.MANAGE_MESSAGES | Permission.ADMINISTRATOR
    const everyoneManages = ((everyone?.permissions ?? 0n) & managing) !== 0n
    const managerRoleIds = server.roles
        .filter((role) => !role.isEveryone && (role.permissions & managing) !== 0n)
        .map((role) => role.id)
    const channel = place.channelId ? server.channels.find((one) => one.id === place.channelId) : undefined
    // No role manages messages: only the owner may receive.
    const members =
        everyoneManages || managerRoleIds.length > 0
            ? await membership.channelMembers(serverId, {
                  viewers: channel ? channelViewers(server, channel) : null,
                  ...(!everyoneManages && { roleIds: managerRoleIds })
              })
            : []
    const candidates = new Set([server.ownerId, ...members.map((member) => member.userId)])
    candidates.delete(place.userId)
    const viewers = await Promise.all(
        [...candidates].map(async (userId) => {
            const access = await checker.access(serverId, userId)
            return access ? viewerOf(access, now) : null
        })
    )
    return viewers.filter((viewer): viewer is ReportViewer => viewer !== null && sees(viewer, place))
}
