import { Processor, WorkerHost } from '@nestjs/bullmq'
import { CommandBus } from '@nestjs/cqrs'
import { Job } from 'bullmq'
import { QUEUES } from '@/shared/infrastructure/queue/queues'
import { FetchLinkPreviewsCommand } from '../../application'
import { LinkPreviewsJob } from '../../infrastructure/adapters/messaging-jobs'

/** A job waiting longer than this is dropped: a card coming minutes after its message would surprise (D-266). */
export const LINK_PREVIEW_MAX_WAIT_MS = 60_000

/**
 * Link Previews Consumer: Inbound Adapter
 *
 * Fetches a message's link previews (D-116, D-266) on a queue of their own,
 * several at once: a page may take its 3 seconds, and neither other
 * messages' cards nor a ban's deletions (`messaging` queue) wait behind it.
 */
@Processor(QUEUES.LINK_PREVIEWS, { concurrency: 5 })
export class LinkPreviewsConsumer extends WorkerHost {
    constructor(private readonly commandBus: CommandBus) {
        super()
    }

    process(job: Job<LinkPreviewsJob>): Promise<void> {
        return this.take(job, Date.now())
    }

    /** The job, unless it waited too long by `now`. */
    async take(job: Job<LinkPreviewsJob>, now: number): Promise<void> {
        if (now - job.timestamp > LINK_PREVIEW_MAX_WAIT_MS) return
        await this.commandBus.execute(new FetchLinkPreviewsCommand(job.data.messageId))
    }
}
