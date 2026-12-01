import { Inject, Injectable } from '@nestjs/common'
import { MESSAGE_REPOSITORY, MessageAuthor, MessageRepositoryPort } from '../../domain'
import {
    ATTACHMENT_STORAGE,
    AttachmentStoragePort,
    ReportedFile,
    ReportedFileView,
    ReportedMessage,
    ReportedMessagesPort,
    ReportedMessageState,
    ReportedPerson
} from '../ports'
import { attachmentView } from './attachment-views'

const personOf = ({ id, username, displayName, avatarKey }: MessageAuthor): ReportedPerson => ({
    id,
    username,
    displayName,
    avatarKey
})

/**
 * The REPORTED_MESSAGES port (D-264), answered from this module's
 * repository and with its own link rules, so a report's copies of files
 * open as the chat's do. Exported by MessagingModule for reports, which
 * depends on messaging (the LAST_MESSAGES pattern).
 */
@Injectable()
export class ReportedMessages implements ReportedMessagesPort {
    constructor(
        @Inject(MESSAGE_REPOSITORY) private readonly messages: MessageRepositoryPort,
        @Inject(ATTACHMENT_STORAGE) private readonly storage: AttachmentStoragePort
    ) {}

    async messageOf(messageId: string): Promise<ReportedMessage | null> {
        const found = await this.messages.find(messageId)
        if (!found || found.deleted) return null
        return {
            id: found.id,
            channelId: found.channelId,
            type: found.type,
            author: found.author && personOf(found.author),
            content: found.content,
            mentionUsers: found.mentionUsers.map(personOf),
            files: found.attachments.map(
                ({ id, filename, size, contentType, storageKey, thumbnailKey, width, height }) => ({
                    id,
                    filename,
                    size,
                    contentType,
                    storageKey,
                    thumbnailKey,
                    width,
                    height
                })
            ),
            editedAt: found.editedAt,
            createdAt: found.createdAt
        }
    }

    async statesOf(messageIds: string[]): Promise<ReportedMessageState[]> {
        if (messageIds.length === 0) return []
        const live = new Map((await this.messages.findLive(messageIds)).map((message) => [message.id, message]))
        return messageIds.map((id) => {
            const message = live.get(id)
            return { id, editedAt: message?.editedAt ?? null, deleted: !message }
        })
    }

    fileViews(files: ReportedFile[]): Promise<ReportedFileView[]> {
        return Promise.all(files.map((file) => attachmentView(this.storage, file)))
    }
}
