import { CommandBus } from '@nestjs/cqrs'
import { MessageDeletedEvent } from '@/modules/messaging'
import { CloseReportsOfDeletedMessagesCommand } from '../../commands/close-reports-of-deleted-messages/close-reports-of-deleted-messages.command'
import { CloseReportsOfDeletedMessageHandler } from './close-reports-of-deleted-message.handler'

describe('CloseReportsOfDeletedMessageHandler (D-114)', () => {
    const bus = () => ({ execute: jest.fn(async (_command: unknown) => undefined) })

    it("closes them when a moderator deletes someone else's message, not when its author deletes it", async () => {
        const commandBus = bus()
        const handler = new CloseReportsOfDeletedMessageHandler(commandBus as unknown as CommandBus)

        await handler.handle(new MessageDeletedEvent('m1', 'hoi-dap', 'khanh', 'khanh'))
        await handler.handle(new MessageDeletedEvent('m2', 'hoi-dap', 'binh', 'khanh'))

        expect(commandBus.execute.mock.calls.map(([command]) => command)).toEqual([
            new CloseReportsOfDeletedMessagesCommand(['m2'], 'binh', 'channel')
        ])
    })
})
