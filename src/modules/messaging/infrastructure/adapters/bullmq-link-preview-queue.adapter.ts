import { Injectable } from '@nestjs/common'
import { InjectQueue } from '@nestjs/bullmq'
import { Queue } from 'bullmq'
import { QUEUES, jobIdFor } from '@/shared/infrastructure/queue/queues'
import { LinkPreviewQueuePort } from '../../application/ports'
import { LINK_PREVIEWS_JOB, LinkPreviewsJob } from './messaging-jobs'

/**
 * One job per version of a message's text (its id and when it was written),
 * so queueing it twice is one job. Run once, never again: a page that fails
 * gives no card (REQ-MSG-11), and a card coming minutes late would surprise.
 */
@Injectable()
export class BullMqLinkPreviewQueue implements LinkPreviewQueuePort {
    constructor(@InjectQueue(QUEUES.LINK_PREVIEWS) private readonly queue: Queue<LinkPreviewsJob>) {}

    async fetchLater(messageId: string, at: Date): Promise<void> {
        await this.queue.add(
            LINK_PREVIEWS_JOB,
            { messageId },
            { jobId: jobIdFor('link-previews', `${messageId}-${at.getTime()}`), attempts: 1 }
        )
    }
}
