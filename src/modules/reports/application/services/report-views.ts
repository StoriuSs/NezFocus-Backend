import { ReportedFileView, ReportedMessagesPort } from '@/modules/messaging'
import {
    outranksMember,
    Permission,
    PermissionCheckerPort,
    serverPermissions,
    ServerAccess
} from '@/modules/permissions'
import { UserDirectoryPort } from '@/modules/users'
import { isHidden } from '@/shared/domain'
import {
    ReportAction,
    ReportReason,
    ReportTargetKind,
    ReportTargetRecord,
    ReportTargetStatus,
    ResolvedVia,
    SnapshotPerson
} from '../../domain'

/** A person as a card shows them, the picture as an address. */
export interface ReportPersonView {
    id: string
    username: string | null
    displayName: string | null
    avatarUrl: string | null
}

/** What became of the thing since it was reported (spec 04 S-SET-08 › Dòng trên bản lưu, REPORT-EDGE). */
export interface ReportNowView {
    /** A message: still there, edited since, or deleted; null for a profile. */
    message: 'present' | 'edited' | 'deleted' | null
    /** The person: in the server, timed out, gone from it, or their account deleted. */
    member: 'present' | 'timed_out' | 'left' | 'deleted'
    timeoutUntil: Date | null
    /** A profile: its name, username, picture or bio changed since. */
    profileChanged: boolean
    /** Their name now ("tên hiện tại: Lan Vũ"); null once deleted. */
    displayName: string | null
}

/** One target as the Reports page shows it (C-51): never who reported it. */
export interface ReportTargetView {
    id: string
    kind: ReportTargetKind
    status: ReportTargetStatus
    channelId: string | null
    messageId: string | null
    /** The person as reported: the message's author, or the profile. */
    person: ReportPersonView
    /** A message as reported: its text, the people it names, links to the copies of its files. */
    message: {
        content: string
        mentionUsers: { id: string; username: string | null; displayName: string | null }[]
        files: ReportedFileView[]
        createdAt: Date
        editedAt: Date | null
    } | null
    /** A profile's bio as reported. */
    bio: string | null
    reports: { id: string; reason: ReportReason; description: string | null; createdAt: Date }[]
    now: ReportNowView
    /** What the viewer may do to the person (servers' rules: permission and rank, D-264). */
    act: { timeout: boolean; kick: boolean; ban: boolean }
    resolution: {
        by: ReportPersonView | null
        at: Date
        via: ResolvedVia
        actions: ReportAction[]
    } | null
    /** When it was first reported. */
    createdAt: Date
}

/** What the views read. */
export interface ReportViewSources {
    checker: PermissionCheckerPort
    messages: ReportedMessagesPort
    users: UserDirectoryPort
}

/** The picture's address, or none when it cannot be signed: a card never fails for a picture. */
async function addressOf(users: UserDirectoryPort, key: string | null): Promise<string | null> {
    if (!key) return null
    try {
        return await users.avatarUrl(key)
    } catch {
        return null
    }
}

const personView = async (users: UserDirectoryPort, person: SnapshotPerson): Promise<ReportPersonView> => ({
    id: person.id,
    username: person.username,
    displayName: person.displayName,
    avatarUrl: await addressOf(users, person.avatarKey)
})

/**
 * The targets as the viewer's cards, in the order given: the copy with
 * links to its files and pictures (an hour, D-264), what became of the
 * thing and its person since, and what the viewer may do to that person.
 */
export async function reportTargetViews(
    { checker, messages, users }: ReportViewSources,
    viewer: ServerAccess,
    targets: ReportTargetRecord[],
    now: Date = new Date()
): Promise<ReportTargetView[]> {
    const messageIds = targets.flatMap((target) => (target.messageId ? [target.messageId] : []))
    const states = new Map((await messages.statesOf(messageIds)).map((state) => [state.id, state]))
    const viewerPermissions = serverPermissions(viewer.server, viewer.member, now)

    return Promise.all(
        targets.map(async (target): Promise<ReportTargetView> => {
            const snapshot = target.snapshot
            const reported = snapshot.kind === 'message' ? snapshot.author : snapshot.person
            const serverId = target.serverId
            const [member, account, resolver] = await Promise.all([
                checker.access(serverId, target.userId),
                users.findById(target.userId),
                target.resolvedById ? users.findById(target.resolvedById) : Promise.resolve(null)
            ])
            const gone = !account || isHidden(account)
            const timedOut =
                member?.member.timeoutUntil && member.member.timeoutUntil.getTime() > now.getTime()
                    ? member.member.timeoutUntil
                    : null
            const state = target.messageId ? states.get(target.messageId) : undefined
            const reach = !gone && member !== null && outranksMember(viewer.server, viewer.member, member.member)
            const holds = (bit: bigint) => reach && (viewerPermissions & bit) !== 0n
            const messageNow = (): ReportNowView['message'] => {
                if (snapshot.kind !== 'message') return null
                if (!state || state.deleted) return 'deleted'
                const then = snapshot.editedAt?.getTime() ?? null
                return state.editedAt && state.editedAt.getTime() !== then ? 'edited' : 'present'
            }
            const targetIsAdmin =
                member !== null &&
                (serverPermissions(viewer.server, member.member, now) & Permission.ADMINISTRATOR) !== 0n

            return {
                id: target.id,
                kind: target.kind,
                status: target.status,
                channelId: target.channelId,
                messageId: target.messageId,
                person: await personView(users, reported),
                message:
                    snapshot.kind === 'message'
                        ? {
                              content: snapshot.content,
                              mentionUsers: snapshot.mentionUsers,
                              files: await messages.fileViews(snapshot.files),
                              createdAt: snapshot.createdAt,
                              editedAt: snapshot.editedAt
                          }
                        : null,
                bio: snapshot.kind === 'profile' ? snapshot.bio : null,
                reports: target.reports.map(({ id, reason, description, createdAt }) => ({
                    id,
                    reason,
                    description,
                    createdAt
                })),
                now: {
                    message: messageNow(),
                    member: gone ? 'deleted' : !member ? 'left' : timedOut ? 'timed_out' : 'present',
                    timeoutUntil: gone ? null : timedOut,
                    profileChanged:
                        snapshot.kind === 'profile' &&
                        !gone &&
                        (account.displayName !== snapshot.person.displayName ||
                            account.username !== snapshot.person.username ||
                            account.bio !== snapshot.bio ||
                            account.avatarUrl !== snapshot.person.avatarSourceKey),
                    displayName: gone ? null : account.displayName
                },
                act: {
                    timeout: holds(Permission.MODERATE_MEMBERS) && !targetIsAdmin,
                    kick: holds(Permission.KICK_MEMBERS),
                    ban: holds(Permission.BAN_MEMBERS)
                },
                resolution:
                    target.resolution && target.resolvedAt
                        ? {
                              by: resolver
                                  ? {
                                        id: resolver.id,
                                        username: isHidden(resolver) ? null : resolver.username,
                                        displayName: isHidden(resolver) ? null : resolver.displayName,
                                        avatarUrl: isHidden(resolver)
                                            ? null
                                            : await addressOf(users, resolver.avatarUrl)
                                    }
                                  : null,
                              at: target.resolvedAt,
                              via: target.resolution.via,
                              actions: target.resolution.actions
                          }
                        : null,
                createdAt: target.createdAt
            }
        })
    )
}
