import { Logger } from '@nestjs/common'
import { linksWithoutEmbed, MessageRecord, previewLinks } from '../../domain'
import { LinkPreviewQueuePort } from '../ports'

const logger = new Logger('LinkPreviewQueueing')

/**
 * Queue the fetching of a message's link previews when its text has a link
 * still without a card (D-116, D-266). The message is saved already: a queue
 * that is down costs its cards, never the message.
 */
export async function fetchPreviewsLater(
    queue: LinkPreviewQueuePort,
    siteOrigin: string,
    message: MessageRecord,
    at: Date
): Promise<void> {
    if (!linksWithoutEmbed(message.embeds, previewLinks(message.content, siteOrigin)).length) return
    try {
        await queue.fetchLater(message.id, at)
    } catch (error) {
        logger.warn(`Link previews of message ${message.id} not queued: ${(error as Error).message}`)
    }
}
