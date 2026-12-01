import { Inject, Logger } from '@nestjs/common'
import { CommandHandler, EventBus, ICommandHandler } from '@nestjs/cqrs'
import { PERMISSION_CHECKER, Permission, PermissionCheckerPort } from '@/modules/permissions'
import { CHANNEL_DIRECTORY, ChannelDirectoryPort, ROLE_DIRECTORY, RoleDirectoryPort } from '@/modules/servers'
import { USER_DIRECTORY, UserDirectoryPort } from '@/modules/users'
import {
    CannotRemoveEmbedError,
    Embed,
    EmbedNotFoundError,
    embedOf,
    linksWithoutEmbed,
    MESSAGE_REPOSITORY,
    MessageNotFoundError,
    MessageRecord,
    MessageRepositoryPort,
    previewLinks,
    removeEmbed,
    TimedOutError,
    withFound
} from '../../../domain'
import { MessageUpdatedEvent } from '../../events/message-updated.event'
import { MESSAGING_SETTINGS, MessagingSettings } from '../../messaging-settings'
import {
    ATTACHMENT_STORAGE,
    AttachmentStoragePort,
    DM_ACCESS,
    DmAccessPort,
    FILE_CLEANUP,
    FileCleanupPort,
    LINK_PREVIEWS,
    LinkPreviewsPort
} from '../../ports'
import { ChannelSources, timedOutUntil } from '../../services/channel-access'
import { openMessage } from '../../services/message-access'
import { messageViews } from '../../services/message-views'
import { CleanUpLinkImagesCommand, FetchLinkPreviewsCommand, RemoveEmbedCommand } from './embed.commands'

/**
 * The link-previews job (REQ-MSG-11, D-116, D-266): the cards the text still
 * lacks, fetched at once, written only if the text and its cards are still
 * those read (an edit or a card taken away meanwhile wins: an edit queues
 * its own job), and told to the channel only when a card was found. A page
 * that gives none is no error: no card, nothing said (L1).
 */
@CommandHandler(FetchLinkPreviewsCommand)
export class FetchLinkPreviewsHandler implements ICommandHandler<FetchLinkPreviewsCommand> {
    private readonly logger = new Logger(FetchLinkPreviewsHandler.name)

    constructor(
        @Inject(MESSAGE_REPOSITORY) private readonly messages: MessageRepositoryPort,
        @Inject(LINK_PREVIEWS) private readonly previews: LinkPreviewsPort,
        @Inject(CHANNEL_DIRECTORY) private readonly channels: ChannelDirectoryPort,
        @Inject(USER_DIRECTORY) private readonly users: UserDirectoryPort,
        @Inject(ROLE_DIRECTORY) private readonly roles: RoleDirectoryPort,
        @Inject(ATTACHMENT_STORAGE) private readonly files: AttachmentStoragePort,
        @Inject(MESSAGING_SETTINGS) private readonly settings: MessagingSettings,
        private readonly events: EventBus
    ) {}

    /** What telling the channel reads. */
    private get told(): Told {
        return { channels: this.channels, users: this.users, roles: this.roles, files: this.files, events: this.events }
    }

    async execute({ messageId }: FetchLinkPreviewsCommand): Promise<void> {
        const message = await this.messages.find(messageId)
        if (!message || message.deleted || message.type !== 'regular') return
        const links = previewLinks(message.content, this.settings.siteOrigin)
        const missing = linksWithoutEmbed(message.embeds, links)
        if (!missing.length) return

        const found = new Map<string, Embed>()
        // One link failing (the storage, the picture's queue) costs its card only, not the others'.
        const settled = await Promise.allSettled(
            missing.map(async (url) => {
                const page = await this.previews.preview(url)
                if (page) found.set(url, embedOf(url, page))
            })
        )
        for (const result of settled) {
            if (result.status === 'rejected')
                this.logger.warn(`A link preview of ${messageId} failed: ${result.reason}`)
        }
        if (!found.size) return
        const saved = await this.messages.replaceEmbeds(
            messageId,
            { content: message.content, embeds: message.embeds },
            withFound(message.embeds, links, found)
        )
        if (saved) await tellChanged(this.told, saved)
    }
}

/**
 * Taking a link preview away for everyone (L6, REQ-MSG-11): checked as
 * deleting the message is (timed out first; the author, or MANAGE_MESSAGES
 * in a server whatever the hierarchy; in a DM only the author, as no one
 * manages one). The card keeps its place and never comes back; one taken
 * away already is done, and says nothing again. Written only if the cards
 * are still those read: a job or an edit meanwhile is read again.
 */
@CommandHandler(RemoveEmbedCommand)
export class RemoveEmbedHandler implements ICommandHandler<RemoveEmbedCommand> {
    constructor(
        @Inject(MESSAGE_REPOSITORY) private readonly messages: MessageRepositoryPort,
        @Inject(CHANNEL_DIRECTORY) private readonly channels: ChannelDirectoryPort,
        @Inject(PERMISSION_CHECKER) private readonly permissions: PermissionCheckerPort,
        @Inject(DM_ACCESS) private readonly dms: DmAccessPort,
        @Inject(USER_DIRECTORY) private readonly users: UserDirectoryPort,
        @Inject(ROLE_DIRECTORY) private readonly roles: RoleDirectoryPort,
        @Inject(ATTACHMENT_STORAGE) private readonly files: AttachmentStoragePort,
        private readonly events: EventBus
    ) {}

    /** Where opening a channel reads (services/channel-access.ts). */
    private get access(): ChannelSources {
        return { channels: this.channels, checker: this.permissions, dms: this.dms }
    }

    /** What telling the channel reads. */
    private get told(): Told {
        return { channels: this.channels, users: this.users, roles: this.roles, files: this.files, events: this.events }
    }

    async execute({ userId, messageId, index }: RemoveEmbedCommand): Promise<void> {
        for (let attempt = 0; ; attempt++) {
            const now = new Date()
            const { message, channel } = await openMessage(this.messages, this.access, messageId, userId, now)
            // Timed out comes before any other reason, as when deleting (REQ-MSG-05).
            const until = timedOutUntil(channel, now)
            if (until) throw new TimedOutError(until)
            const manages = (channel.permissions & Permission.MANAGE_MESSAGES) !== 0n
            if (!manages && message.author?.id !== userId) throw new CannotRemoveEmbedError()

            const embeds = removeEmbed(message.embeds, index)
            if (embeds === 'missing') throw new EmbedNotFoundError(messageId, index)
            if (embeds === 'removed') return
            const saved = await this.messages.replaceEmbeds(
                messageId,
                { content: message.content, embeds: message.embeds },
                embeds
            )
            if (saved) return tellChanged(this.told, saved)
            // Changed meanwhile (deleted, edited, a card found): read again, a few times at most.
            if (attempt === 2) throw new MessageNotFoundError(messageId)
        }
    }
}

/** Where telling a channel its message changed reads: its server, and what the message's view names. */
interface Told {
    channels: ChannelDirectoryPort
    users: UserDirectoryPort
    roles: RoleDirectoryPort
    files: AttachmentStoragePort
    events: EventBus
}

/** Tell the message's channel its cards changed (`message.updated`), as everyone sees it. */
async function tellChanged({ channels, users, roles, files, events }: Told, message: MessageRecord): Promise<void> {
    // A DM has no server: no roles to name.
    const serverId = await channels.serverIdOf(message.channelId)
    const [view] = await messageViews({ users, roles, files }, serverId, [message])
    events.publish(new MessageUpdatedEvent(view, 'embeds'))
}

/** How many pictures one round of the clean-up forgets; the rest wait for the next round. */
const CLEAN_UP_BATCH = 500
/** A picture no card has taken for this long, and no message shows, goes: a page's cache lasts as long (D-266). */
const UNUSED_FOR_MS = 24 * 3600_000

/**
 * Every day (src/maintenance): the link preview pictures no card took for 24
 * hours and no message shows any more (D-266). Their rows go first, in one
 * statement with that check, so a card taking one meanwhile either keeps it
 * or finds none and fetches it again; their files go through the
 * file-cleanup queue, which retries.
 */
@CommandHandler(CleanUpLinkImagesCommand)
export class CleanUpLinkImagesHandler implements ICommandHandler<CleanUpLinkImagesCommand> {
    constructor(
        @Inject(LINK_PREVIEWS) private readonly previews: LinkPreviewsPort,
        @Inject(FILE_CLEANUP) private readonly cleanup: FileCleanupPort
    ) {}

    async execute({ now }: CleanUpLinkImagesCommand): Promise<void> {
        const before = new Date(now.getTime() - UNUSED_FOR_MS)
        for (;;) {
            const keys = await this.previews.takeUnusedImages(before, CLEAN_UP_BATCH)
            for (const key of keys) await this.cleanup.deleteFileLater(key)
            if (keys.length < CLEAN_UP_BATCH) return
        }
    }
}

export const EMBED_COMMAND_HANDLERS = [FetchLinkPreviewsHandler, RemoveEmbedHandler, CleanUpLinkImagesHandler]
