import { reportWorld } from '../../report-test-world.shared-spec'
import { CloseReportsOfDeletedMessagesCommand } from './close-reports-of-deleted-messages.command'
import { CloseReportsOfDeletedMessagesHandler } from './close-reports-of-deleted-messages.handler'

describe('CloseReportsOfDeletedMessagesHandler (D-114)', () => {
    it('tells the reporters of each target closed, and the receivers', async () => {
        const world = reportWorld()
        world.reports.closeOfMessages.mockResolvedValue([
            {
                id: 't1',
                serverId: 'ot',
                kind: 'message',
                userId: 'khanh',
                channelId: 'hoi-dap',
                snapshot: {
                    kind: 'message',
                    author: {
                        id: 'khanh',
                        username: 'khanh',
                        displayName: null,
                        avatarKey: null,
                        avatarSourceKey: null
                    },
                    content: 'x',
                    mentionUsers: [],
                    files: [],
                    createdAt: new Date(),
                    editedAt: null
                },
                reporterIds: ['phong']
            }
        ])
        const handler = new CloseReportsOfDeletedMessagesHandler(
            world.reports,
            world.checker,
            world.membership,
            world.channels,
            world.notifier,
            world.events
        )

        await handler.execute(new CloseReportsOfDeletedMessagesCommand(['m1'], 'binh', 'channel'))

        expect(world.reports.closeOfMessages).toHaveBeenCalledWith(['m1'], 'binh', 'channel', expect.any(Date))
        // A name the person never set: their username, as reported.
        expect(world.notifier.reportReviewed).toHaveBeenCalledWith(
            expect.objectContaining({ channelId: 'hoi-dap', personName: 'khanh' }),
            ['phong']
        )
        expect(world.events.publish).toHaveBeenCalled()
    })
})
