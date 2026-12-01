import { AccessServer, channelPermissions, Permission, PermissionCheckerPort } from '@/modules/permissions'
import { ReportedMessage, ReportedMessagesPort } from '@/modules/messaging'
import { ChannelDirectoryPort } from '@/modules/servers'
import { DirectoryUser, UserDirectoryPort } from '@/modules/users'
import { isHidden } from '@/shared/domain'
import { ReportAbout, ReportRuleError, ReportTargetNotFoundError, TargetPlace } from '../../domain'

/** What finding the reported thing reads. */
export interface ReportedThingSources {
    checker: PermissionCheckerPort
    channels: ChannelDirectoryPort
    messages: ReportedMessagesPort
    users: UserDirectoryPort
}

/** What a report is about, found and checked for the one reporting it. */
export type ReportedThing = {
    serverId: string
    server: AccessServer
    place: TargetPlace
} & ({ kind: 'message'; message: ReportedMessage } | { kind: 'profile'; person: DirectoryUser })

/**
 * The thing `reporterId` reports, as they may see it (REQ-SAFE-01, spec 11
 * S-MOD-05): a regular message of a channel of a server they view, not
 * theirs and not deleted; or the profile of another member of a server
 * they are in. Anything else they may not know of is NOT_FOUND
 * (NFR-SEC-05): a message of a DM, of a channel they cannot see, deleted;
 * someone not in the server, or an account deleted.
 */
export async function reportedThing(
    { checker, channels, messages, users }: ReportedThingSources,
    reporterId: string,
    about: ReportAbout,
    now: Date
): Promise<ReportedThing> {
    if (about.kind === 'message') {
        const message = await messages.messageOf(about.messageId)
        // A DM's message has no server: DMs are not reported, one blocks instead (D-30).
        const serverId = message && (await channels.serverIdOf(message.channelId))
        const access = serverId ? await checker.access(serverId, reporterId) : null
        const channel = access?.server.channels.find((one) => one.id === message!.channelId)
        if (
            !message ||
            !serverId ||
            !access ||
            !channel ||
            (channelPermissions(access.server, access.member, channel, now) & Permission.VIEW_CHANNEL) === 0n
        ) {
            throw new ReportTargetNotFoundError(`message ${about.messageId}`)
        }
        if (message.type === 'system' || !message.author) throw new ReportRuleError('system_message')
        if (message.author.id === reporterId) throw new ReportRuleError('own_target')
        return {
            kind: 'message',
            serverId,
            server: access.server,
            message,
            place: { userId: message.author.id, channelId: message.channelId }
        }
    }

    const access = await checker.access(about.serverId, reporterId)
    if (!access) throw new ReportTargetNotFoundError(`server ${about.serverId}`)
    if (about.userId === reporterId) throw new ReportRuleError('own_target')
    const [member, person] = await Promise.all([
        checker.access(about.serverId, about.userId),
        users.findById(about.userId)
    ])
    if (!member || !person || isHidden(person)) throw new ReportTargetNotFoundError(`member ${about.userId}`)
    return {
        kind: 'profile',
        serverId: about.serverId,
        server: access.server,
        person,
        place: { userId: about.userId, channelId: null }
    }
}
