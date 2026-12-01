import { EventBus } from '@nestjs/cqrs'
import { ReportedMessage, ReportedMessagesPort } from '@/modules/messaging'
import { NotifierPort } from '@/modules/notifications'
import { AccessServer, EVERYONE_DEFAULT_PERMISSIONS, Permission, PermissionCheckerPort } from '@/modules/permissions'
import { ChannelDirectoryPort, MembershipPort } from '@/modules/servers'
import { DirectoryUser, UserDirectoryPort } from '@/modules/users'
import { ReportOutcome, ReportRepositoryPort } from '../domain'
import { ReportFilesPort, ReportLimitPort } from './ports'

/*
 * One server for the reports handler specs, in memory (spec 04 S-SET-08,
 * world A): "ot", An the owner; Bình holding Trưởng nhóm (MANAGE_MESSAGES,
 * timeouts, kicks); Chi, Khánh and Phong members. Channels #hoi-dap, and
 * #bi-mat private to no role (only An sees it).
 */

export const SERVER: AccessServer = {
    ownerId: 'an',
    roles: [
        { id: 'everyone', permissions: EVERYONE_DEFAULT_PERMISSIONS, position: 0, isEveryone: true },
        {
            id: 'lead',
            permissions: Permission.MANAGE_MESSAGES | Permission.MODERATE_MEMBERS | Permission.KICK_MEMBERS,
            position: 1,
            isEveryone: false
        }
    ],
    channels: [
        {
            id: 'hoi-dap',
            type: 'text',
            isPrivate: false,
            viewRoleIds: [],
            sendMode: 'everyone',
            taskBoardEnabled: false
        },
        { id: 'bi-mat', type: 'text', isPrivate: true, viewRoleIds: [], sendMode: 'everyone', taskBoardEnabled: false }
    ]
}

const MEMBERS = ['an', 'binh', 'chi', 'khanh', 'phong']

const person = (id: string): DirectoryUser => ({
    id,
    email: `${id}@example.test`,
    roles: ['user'],
    username: id,
    displayName: id[0]!.toUpperCase() + id.slice(1),
    avatarUrl: `avatars/${id}.png`,
    bio: `Bio of ${id}`,
    completedAt: new Date(0),
    deletedAt: null,
    deletionRequestedAt: null
})

/** Khánh's message in #hoi-dap, with one file. */
export const SOLD: ReportedMessage = {
    id: 'm-sold',
    channelId: 'hoi-dap',
    type: 'regular',
    author: { id: 'khanh', username: 'khanh', displayName: 'Khánh', avatarKey: 'avatars/khanh.png' },
    content: 'Bán đề thi giữa kỳ có đáp án 50k',
    mentionUsers: [],
    files: [
        {
            id: 'f1',
            filename: 'de-1.jpg',
            size: 2048,
            contentType: 'image/jpeg',
            storageKey: 'attachments/f1',
            thumbnailKey: 'attachments/thumb-f1.webp',
            width: 800,
            height: 600
        }
    ],
    editedAt: null,
    createdAt: new Date('2026-10-18T13:05:00Z')
}

export function reportWorld() {
    const members = new Map<string, string[]>(MEMBERS.map((id) => [id, id === 'binh' ? ['lead'] : []]))
    const messages = new Map<string, ReportedMessage>([[SOLD.id, SOLD]])

    const checker = {
        access: jest.fn(async (serverId: string, userId: string) =>
            serverId === 'ot' && members.has(userId)
                ? { server: SERVER, member: { userId, roleIds: members.get(userId)!, timeoutUntil: null } }
                : null
        )
    } as unknown as PermissionCheckerPort & { access: jest.Mock }
    const membership = {
        channelMembers: jest.fn(async (_serverId: string, { roleIds }: { roleIds?: string[] }) =>
            [...members.entries()]
                .filter(([, held]) => !roleIds || held.some((role) => roleIds.includes(role)))
                .map(([userId]) => ({ userId, joinedAt: new Date(0) }))
        ),
        membersAmong: jest.fn(async (_serverId: string, userIds: string[]) => userIds.filter((id) => members.has(id)))
    } as unknown as MembershipPort & { membersAmong: jest.Mock }
    const channels = {
        serverIdOf: jest.fn(async (channelId: string) =>
            SERVER.channels.some((one) => one.id === channelId) ? 'ot' : null
        ),
        namesOf: jest.fn(async () => ({ servers: new Map([['ot', 'Ôn thi Giải tích 2']]), channels: new Map() }))
    } as unknown as ChannelDirectoryPort
    const reported = {
        messageOf: jest.fn(async (id: string) => messages.get(id) ?? null),
        statesOf: jest.fn(async (ids: string[]) =>
            ids.map((id) => ({ id, editedAt: null, deleted: !messages.has(id) }))
        ),
        fileViews: jest.fn(async () => [])
    } as unknown as ReportedMessagesPort
    const users = {
        findById: jest.fn(async (id: string) => person(id)),
        timeZoneOf: jest.fn(async () => 'Asia/Ho_Chi_Minh'),
        avatarUrl: jest.fn(async (key: string | null) => (key ? `https://storage.test/${key}` : null))
    } as unknown as UserDirectoryPort & { findById: jest.Mock }

    let hits = 0
    const limit = {
        hit: jest.fn(async () => {
            hits += 1
            return { count: hits, limited: hits > 20, retryAfterSeconds: 60 }
        }),
        release: jest.fn(async () => {
            hits -= 1
        })
    } satisfies ReportLimitPort
    const copied = new Map<string, string>()
    const files = {
        copy: jest.fn(async (from: string, to: string) => {
            copied.set(to, from)
            return true
        }),
        delete: jest.fn(async (key: string) => void copied.delete(key))
    } satisfies ReportFilesPort

    const outcome: { next: ReportOutcome[] } = { next: [] }
    const reports = {
        openTargetOf: jest.fn(async () => null),
        report: jest.fn(
            async (_serverId, _about, target) =>
                outcome.next.shift() ??
                (target ? { kind: 'opened', targetId: target.id, firstFor: ['an', 'binh'] } : { kind: 'gone' })
        ),
        findTarget: jest.fn(),
        openPage: jest.fn(async () => ({ items: [], more: false })),
        closedPage: jest.fn(async () => ({ items: [], total: 0 })),
        serversWithOpen: jest.fn(async () => []),
        countOpen: jest.fn(async () => 0),
        // Claimed, with the target as findTarget gives it (its reports read under the lock).
        claim: jest.fn(async (id: string) => ({ kind: 'claimed', target: await reports.findTarget(id) })),
        release: jest.fn(async () => undefined),
        settle: jest.fn(async () => undefined),
        closeOfMessages: jest.fn(async () => []),
        orphanFiles: jest.fn(async () => []),
        forgetFiles: jest.fn(async () => undefined)
    } as unknown as ReportRepositoryPort & Record<keyof ReportRepositoryPort, jest.Mock>

    const notifier = {
        reportsPending: jest.fn(async () => undefined),
        reportReviewed: jest.fn(async () => undefined)
    } as unknown as NotifierPort & { reportsPending: jest.Mock; reportReviewed: jest.Mock }
    const events = { publish: jest.fn() } as unknown as EventBus & { publish: jest.Mock }

    return {
        members,
        messages,
        checker,
        membership,
        channels,
        reported,
        users,
        limit,
        files,
        copied,
        reports,
        outcome,
        notifier,
        events,
        hits: () => hits
    }
}
