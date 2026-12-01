import { CommandBus } from '@nestjs/cqrs'
import { MessagesBulkDeletedEvent } from '@/modules/messaging'
import { CloseReportsOfDeletedMessagesCommand } from '../../commands/close-reports-of-deleted-messages/close-reports-of-deleted-messages.command'
import { CloseReportsOfBannedMessagesHandler } from './close-reports-of-banned-messages.handler'

describe('CloseReportsOfBannedMessagesHandler (D-114)', () => {
    const bus = () => ({ execute: jest.fn(async (_command: unknown) => undefined) })

    it("closes those of a ban's recent messages, naming who banned", async () => {
        const commandBus = bus()

        await new CloseReportsOfBannedMessagesHandler(commandBus as unknown as CommandBus).handle(
            new MessagesBulkDeletedEvent('hoi-dap', ['m1', 'm2'], 'binh')
        )

        expect(commandBus.execute).toHaveBeenCalledWith(
            new CloseReportsOfDeletedMessagesCommand(['m1', 'm2'], 'binh', 'ban')
        )
    })
})
