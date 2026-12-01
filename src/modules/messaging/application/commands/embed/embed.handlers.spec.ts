import { EventBus } from '@nestjs/cqrs'
import { AccessServer, EVERYONE_DEFAULT_PERMISSIONS, Permission, PermissionCheckerPort } from '@/modules/permissions'
import { ChannelDirectoryPort, RoleDirectoryPort } from '@/modules/servers'
import { UserDirectoryPort } from '@/modules/users'
import {
    CannotRemoveEmbedError,
    Embed,
    EmbedNotFoundError,
    MessageRepositoryPort,
    PagePreview,
    StoredEmbed,
    StoredMessage,
    TimedOutError
} from '../../../domain'
import { dms } from '../../dm-test-world.shared-spec'
import { MessageUpdatedEvent } from '../../events/message-updated.event'
import { AttachmentStoragePort, FileCleanupPort, LinkPreviewsPort } from '../../ports'
import { CleanUpLinkImagesCommand, FetchLinkPreviewsCommand, RemoveEmbedCommand } from './embed.commands'
import { CleanUpLinkImagesHandler, FetchLinkPreviewsHandler, RemoveEmbedHandler } from './embed.handlers'

const server: AccessServer = {
    ownerId: 'an',
    roles: [
        { id: 'everyone', permissions: EVERYONE_DEFAULT_PERMISSIONS, position: 0, isEveryone: true },
        { id: 'quan-ly', permissions: Permission.MANAGE_MESSAGES, position: 1, isEveryone: false }
    ],
    channels: [
        {
            id: 'tai-lieu',
            type: 'text',
            isPrivate: false,
            viewRoleIds: [],
            sendMode: 'everyone',
            taskBoardEnabled: false
        }
    ]
}

const card = (url: string, title = url): Embed => ({
    url,
    kind: 'text',
    siteName: 'site',
    title,
    author: null,
    description: null,
    image: null,
    video: false
})

const page = (title: string): PagePreview => ({
    siteName: 'tailieu-giaitich.vn',
    title,
    author: null,
    description: 'Tổng hợp chương 1-5',
    image: { key: 'link-images/a.webp', width: 80, height: 80 },
    video: false,
    large: false
})

/**
 * #tai-lieu of one server: Bình a member, Chi a moderator (MANAGE_MESSAGES),
 * Phong timed out; a DM of An and Chi. One message, kept in memory.
 */
function world(content: string, { channelId = 'tai-lieu', by = 'binh', embeds = [] as StoredEmbed[] } = {}) {
    const message: StoredMessage = {
        id: 'm1',
        channelId,
        type: 'regular',
        author: { id: by, username: by, displayName: by, avatarKey: null },
        content,
        systemEvent: null,
        systemData: null,
        replyTo: null,
        pinned: false,
        systemUser: null,
        systemUsers: [],
        mentionEveryone: false,
        mentionHereUserIds: [],
        mentionRoleIds: [],
        mentionUsers: [],
        attachments: [],
        embeds,
        editedAt: null,
        createdAt: new Date('2026-10-16T20:30:00Z'),
        deleted: false
    }
    const messages = {
        find: jest.fn(async () => ({ ...message, embeds: [...message.embeds] })),
        replaceEmbeds: jest.fn(
            async (_id: string, seen: { content: string; embeds: StoredEmbed[] }, next: StoredEmbed[]) => {
                if (seen.content !== message.content || JSON.stringify(seen.embeds) !== JSON.stringify(message.embeds))
                    return null
                message.embeds = next
                return { ...message }
            }
        )
    } as unknown as jest.Mocked<MessageRepositoryPort>
    const channels = {
        serverIdOf: jest.fn(async (id: string) => (id === 'tai-lieu' ? 'ot' : null))
    } as unknown as ChannelDirectoryPort
    const checker: PermissionCheckerPort = {
        access: jest.fn(async (_serverId: string, userId: string) => ({
            server,
            member: {
                userId,
                roleIds: userId === 'chi' ? ['quan-ly'] : [],
                timeoutUntil: userId === 'phong' ? new Date(Date.now() + 3600_000) : null
            }
        }))
    }
    const found = new Map<string, PagePreview | null>()
    const previews = {
        preview: jest.fn(async (url: string) => found.get(url) ?? null),
        takeUnusedImages: jest.fn()
    } as unknown as jest.Mocked<LinkPreviewsPort>
    const users = { avatarUrl: async () => null } as unknown as UserDirectoryPort
    const roles = { rolesOf: async () => [] } as unknown as RoleDirectoryPort
    const files = { readLink: async (key: string) => `signed:${key}` } as unknown as AttachmentStoragePort
    const events = { publish: jest.fn() }
    const bus = events as unknown as EventBus
    const dmAccess = dms({ conversations: [{ channelId: 'dm-an-chi', userIds: ['an', 'chi'] }] })
    const settings = { siteOrigin: 'https://nezfocus.vn' }

    const fetcher = new FetchLinkPreviewsHandler(messages, previews, channels, users, roles, files, settings, bus)
    const remover = new RemoveEmbedHandler(messages, channels, checker, dmAccess, users, roles, files, bus)
    return {
        message,
        messages,
        found,
        previews,
        events,
        fetch: () => fetcher.execute(new FetchLinkPreviewsCommand('m1')),
        remove: (userId: string, index: number) => remover.execute(new RemoveEmbedCommand(userId, 'm1', index))
    }
}

describe('FetchLinkPreviewsHandler (REQ-MSG-11, D-116, D-266)', () => {
    it('writes the cards found in the order of the links, and tells the channel only of the cards', async () => {
        const { fetch, found, message, events } = world('https://a.vn/x và https://b.vn/y')
        found.set('https://b.vn/y', page('Đề thi thử'))
        found.set('https://a.vn/x', page('Đề cương'))

        await fetch()

        expect(message.embeds.map((embed) => (embed as Embed).title)).toEqual(['Đề cương', 'Đề thi thử'])
        expect(message.embeds[0]).toMatchObject({ kind: 'small', image: { key: 'link-images/a.webp' } })
        const [event] = events.publish.mock.calls[0]! as [MessageUpdatedEvent]
        expect(event.change).toBe('embeds')
        expect(event.message.embeds[1]).toMatchObject({
            index: 1,
            title: 'Đề thi thử',
            image: { url: 'signed:link-images/a.webp', width: 80, height: 80 }
        })
    })

    it('writes the cards found even when another link failed on the way (review R2)', async () => {
        const { fetch, found, message, previews } = world('https://a.vn https://b.vn')
        found.set('https://b.vn', page('Đề thi thử'))
        previews.preview.mockImplementationOnce(async () => {
            throw new Error('storage down')
        })

        await fetch()

        expect(message.embeds.map((embed) => embed.url)).toEqual(['https://b.vn'])
    })

    it('says nothing when no page gives a card (L1)', async () => {
        const { fetch, messages, events } = world('https://a.vn')

        await fetch()

        expect(messages.replaceEmbeds).not.toHaveBeenCalled()
        expect(events.publish).not.toHaveBeenCalled()
    })

    it('fetches only links without a card: one taken away never comes back (L6)', async () => {
        const { fetch, previews } = world('https://a.vn https://b.vn', {
            embeds: [{ url: 'https://a.vn', removed: true }]
        })

        await fetch()

        expect(previews.preview.mock.calls).toEqual([['https://b.vn']])
    })

    it('writes nothing when the text was edited meanwhile: the edit queued its own job', async () => {
        const { fetch, found, message, messages, events } = world('https://a.vn')
        found.set('https://a.vn', page('Đề cương'))
        // Read before the edit, written after it.
        messages.find.mockResolvedValueOnce({ ...message })
        message.content = 'Đã sửa https://a.vn'

        await fetch()

        expect(message.embeds).toEqual([])
        expect(events.publish).not.toHaveBeenCalled()
    })

    it('does nothing for a deleted message', async () => {
        const { fetch, message, previews } = world('https://a.vn')
        message.deleted = true

        await fetch()

        expect(previews.preview).not.toHaveBeenCalled()
    })
})

describe('RemoveEmbedHandler (L6, REQ-MSG-11)', () => {
    const shown = () => [card('https://a.vn'), card('https://b.vn')]

    it('lets the author take a card away for everyone: it keeps its place, the others their index', async () => {
        const { remove, message, events } = world('https://a.vn https://b.vn', { embeds: shown() })

        await remove('binh', 0)

        expect(message.embeds).toEqual([{ url: 'https://a.vn', removed: true }, card('https://b.vn')])
        const [event] = events.publish.mock.calls[0]! as [MessageUpdatedEvent]
        expect(event.message.embeds.map((embed) => embed.index)).toEqual([1])
    })

    it("lets MANAGE_MESSAGES take one away from someone else's message, no one else", async () => {
        const { remove, message } = world('https://a.vn https://b.vn', { by: 'an', embeds: shown() })

        await expect(remove('binh', 1)).rejects.toBeInstanceOf(CannotRemoveEmbedError)
        await remove('chi', 1)

        expect(message.embeds[1]).toEqual({ url: 'https://b.vn', removed: true })
    })

    it('refuses someone timed out before anything else', async () => {
        const { remove } = world('https://a.vn', { by: 'phong', embeds: [card('https://a.vn')] })

        await expect(remove('phong', 0)).rejects.toBeInstanceOf(TimedOutError)
    })

    it('lets only the author in a DM: no one manages one', async () => {
        const { remove } = world('https://a.vn', { channelId: 'dm-an-chi', by: 'an', embeds: [card('https://a.vn')] })

        await expect(remove('chi', 0)).rejects.toBeInstanceOf(CannotRemoveEmbedError)
        await expect(remove('an', 0)).resolves.toBeUndefined()
    })

    it('says there is no card where there never was one, and takes one away twice quietly', async () => {
        const { remove, events } = world('https://a.vn', { embeds: [{ url: 'https://a.vn', removed: true }] })

        await expect(remove('binh', 2)).rejects.toBeInstanceOf(EmbedNotFoundError)
        await remove('binh', 0)

        expect(events.publish).not.toHaveBeenCalled()
    })

    it('reads again when the cards changed meanwhile, and takes the right one away', async () => {
        const { remove, message, messages } = world('https://a.vn https://b.vn https://c.vn', {
            embeds: [...shown(), card('https://c.vn')]
        })
        // The first read is from before a job wrote the third card.
        messages.find.mockResolvedValueOnce({ ...message, embeds: shown() })

        await remove('binh', 1)

        expect(messages.replaceEmbeds).toHaveBeenCalledTimes(2)
        expect(message.embeds).toEqual([
            card('https://a.vn'),
            { url: 'https://b.vn', removed: true },
            card('https://c.vn')
        ])
    })
})

describe('CleanUpLinkImagesHandler (D-266)', () => {
    it('forgets the pictures unused for 24 hours in rounds, and queues their files', async () => {
        const previews = {
            takeUnusedImages: jest
                .fn()
                .mockResolvedValueOnce(Array.from({ length: 500 }, (_, at) => `link-images/${at}.webp`))
                .mockResolvedValueOnce(['link-images/last.webp'])
        } as unknown as jest.Mocked<LinkPreviewsPort>
        const cleanup = { deleteFileLater: jest.fn() } as unknown as jest.Mocked<FileCleanupPort>
        const now = new Date('2026-12-01T03:00:00Z')

        await new CleanUpLinkImagesHandler(previews, cleanup).execute(new CleanUpLinkImagesCommand(now))

        expect(previews.takeUnusedImages).toHaveBeenCalledWith(new Date('2026-11-30T03:00:00Z'), 500)
        expect(previews.takeUnusedImages).toHaveBeenCalledTimes(2)
        expect(cleanup.deleteFileLater).toHaveBeenCalledTimes(501)
        expect(cleanup.deleteFileLater).toHaveBeenLastCalledWith('link-images/last.webp')
    })
})
