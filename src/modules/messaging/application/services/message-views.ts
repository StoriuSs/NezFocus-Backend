import { RoleDirectoryPort } from '@/modules/servers'
import { UserDirectoryPort } from '@/modules/users'
import {
    Embed,
    isShown,
    MessageAuthor,
    MessageRecord,
    ReactionSummary,
    READ_LINK_TTL_SECONDS,
    RepliedMessage,
    StoredEmbed
} from '../../domain'
import { AttachmentStoragePort } from '../ports'
import { attachmentView, AttachmentView } from './attachment-views'

/** Who wrote a message, the picture as an address. */
export interface MessageAuthorView {
    id: string
    username: string | null
    displayName: string | null
    avatarUrl: string | null
}

/** Someone a message mentions, as its chip names them (D-171). */
export type MentionedUserView = Pick<MessageAuthor, 'id' | 'username' | 'displayName'>

/** A role a message mentions in effect, by its name now (D-171). */
export interface MentionedRoleView {
    id: string
    name: string
}

/** The message a reply answers, as its reply line shows it, its mentions named (D-171). */
export interface RepliedMessageView extends Omit<RepliedMessage, 'author' | 'mentionUsers' | 'mentionRoleIds'> {
    author: MessageAuthorView | null
    mentionUsers: MentionedUserView[]
    mentionRoles: MentionedRoleView[]
}

/**
 * A link preview as the chat draws it (C-52, D-266): `index` is its place
 * among the message's cards (what taking it away names), its picture a link
 * that ends after an hour, like a file's.
 */
export interface EmbedView extends Omit<Embed, 'image'> {
    index: number
    image: { url: string; width: number; height: number } | null
}

/** A message as the API and the socket give it. */
export interface MessageView extends Omit<
    MessageRecord,
    'author' | 'replyTo' | 'systemUser' | 'systemUsers' | 'mentionUsers' | 'mentionRoleIds' | 'attachments' | 'embeds'
> {
    author: MessageAuthorView | null
    replyTo: RepliedMessageView | null
    systemUser: MessageAuthorView | null
    systemUsers: MessageAuthorView[]
    mentionUsers: MentionedUserView[]
    /** Left out once deleted: the client shows its token as an unknown role. */
    mentionRoles: MentionedRoleView[]
    /** Its files with links to them, in the order sent (REQ-MSG-04). */
    attachments: AttachmentView[]
    /** Its link previews still shown, in the order of their links (REQ-MSG-11); those taken away left out. */
    embeds: EmbedView[]
}

/** Where messageViews finds people's pictures, roles' names and files' links. */
export interface MessageViewSources {
    users: UserDirectoryPort
    roles: RoleDirectoryPort
    files: AttachmentStoragePort
}

/**
 * A message as one person reads it in history or the pins: with its
 * reactions, which say whether the reader gave each. Events never carry
 * them (each reader's `me` differs): `reaction.*` events change them.
 */
export interface ReadMessageView extends MessageView {
    reactions: ReactionSummary[]
}

/** The views with each message's reactions as `summaries` has them, none for the others. */
export const withReactions = (views: MessageView[], summaries: Map<string, ReactionSummary[]>): ReadMessageView[] =>
    views.map((view) => ({ ...view, reactions: summaries.get(view.id) ?? [] }))

/** The picture's address, or none when it cannot be signed: a message never fails for a picture. */
async function addressOf(users: UserDirectoryPort, key: string): Promise<string | null> {
    try {
        return await users.avatarUrl(key)
    } catch {
        return null
    }
}

/**
 * The records of one channel (of a server, or a DM: `serverId` null, no roles to name) with each author's picture turned
 * into an address, the authors of the messages they answer and the people
 * system messages are about included, and the roles they mention named
 * (D-171). One signature per picture, however many messages share it: a
 * page of 50 from one conversation signs two or three; one read of the
 * roles for the page.
 */
export async function messageViews(
    { users, roles, files }: MessageViewSources,
    serverId: string | null,
    records: MessageRecord[]
): Promise<MessageView[]> {
    const authors = records.flatMap((record) => [
        record.author,
        record.replyTo?.author ?? null,
        record.systemUser,
        ...record.systemUsers
    ])
    const keys = [...new Set(authors.map((author) => author?.avatarKey).filter((key) => !!key))] as string[]
    const roleIds = [
        ...new Set(records.flatMap((record) => [...record.mentionRoleIds, ...(record.replyTo?.mentionRoleIds ?? [])]))
    ]
    const [urls, named, links, cards] = await Promise.all([
        Promise.all(keys.map(async (key) => [key, await addressOf(users, key)] as const)).then(
            (pairs) => new Map(pairs)
        ),
        (serverId ? roles.rolesOf(serverId, roleIds) : Promise.resolve([])).then(
            (found) => new Map(found.map((role) => [role.id, role.name]))
        ),
        // Signing is local work, no request to the storage (S3StorageService.getSignedReadUrl).
        Promise.all(
            records.map((record) => Promise.all(record.attachments.map((file) => attachmentView(files, file))))
        ),
        Promise.all(records.map((record) => embedViews(files, record.embeds)))
    ])
    const view = (author: MessageAuthor | null): MessageAuthorView | null =>
        author && {
            id: author.id,
            username: author.username,
            displayName: author.displayName,
            avatarUrl: author.avatarKey ? (urls.get(author.avatarKey) ?? null) : null
        }

    const mentions = ({ mentionUsers, mentionRoleIds }: Pick<MessageRecord, 'mentionUsers' | 'mentionRoleIds'>) => ({
        mentionUsers: mentionUsers.map(({ id, username, displayName }) => ({ id, username, displayName })),
        // A role deleted since is left out: the client shows its token as unknown.
        mentionRoles: mentionRoleIds.flatMap((id) => {
            const name = named.get(id)
            return name === undefined ? [] : [{ id, name }]
        })
    })

    return records.map(
        (
            { author, replyTo, systemUser, systemUsers, mentionUsers, mentionRoleIds, embeds: _stored, ...message },
            index
        ) => ({
            ...message,
            author: view(author),
            replyTo: replyTo && {
                id: replyTo.id,
                author: view(replyTo.author),
                content: replyTo.content,
                deleted: replyTo.deleted,
                files: replyTo.files,
                ...mentions(replyTo)
            },
            systemUser: view(systemUser),
            systemUsers: systemUsers.map((person) => view(person)!),
            ...mentions({ mentionUsers, mentionRoleIds }),
            attachments: links[index]!,
            embeds: cards[index]!
        })
    )
}

/** The cards still shown, each with its place among them all and its picture's link. */
async function embedViews(files: AttachmentStoragePort, embeds: StoredEmbed[]): Promise<EmbedView[]> {
    const shown = await Promise.all(
        embeds.map(async (embed, index): Promise<EmbedView | null> => {
            if (!isShown(embed)) return null
            const { image, ...card } = embed
            return {
                ...card,
                index,
                image: image && {
                    url: await files.readLink(image.key, {
                        contentType: 'image/webp',
                        contentDisposition: 'inline',
                        expiresInSeconds: READ_LINK_TTL_SECONDS
                    }),
                    width: image.width,
                    height: image.height
                }
            }
        })
    )
    return shown.filter((view) => view !== null)
}
