import { CommandBus } from '@nestjs/cqrs'
import { Job } from 'bullmq'
import { FetchLinkPreviewsCommand } from '../../application'
import { LinkPreviewsConsumer } from './link-previews.consumer'

describe('LinkPreviewsConsumer (D-266)', () => {
    const setUp = () => {
        const commandBus = { execute: jest.fn().mockResolvedValue(undefined) }
        return { commandBus, consumer: new LinkPreviewsConsumer(commandBus as unknown as CommandBus) }
    }
    const queuedAt = 1_764_000_000_000

    it("fetches a message's cards through the command", async () => {
        const { commandBus, consumer } = setUp()

        await consumer.take({ data: { messageId: 'm1' }, timestamp: queuedAt } as Job, queuedAt + 2_000)

        expect(commandBus.execute).toHaveBeenCalledWith(new FetchLinkPreviewsCommand('m1'))
    })

    it('drops a job that waited more than a minute: the card would come too late', async () => {
        const { commandBus, consumer } = setUp()

        await consumer.take({ data: { messageId: 'm1' }, timestamp: queuedAt } as Job, queuedAt + 61_000)

        expect(commandBus.execute).not.toHaveBeenCalled()
    })
})
