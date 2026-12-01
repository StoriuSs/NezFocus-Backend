import { NotificationsCreatedEvent } from '../../events/notifications-created.event'
import { notificationWorld } from '../../notification-test-world.shared-spec'
import { ListNotificationsQuery } from '../../queries/inbox/inbox.queries'
import { ListNotificationsHandler } from '../../queries/inbox/inbox.handlers'
import { AddReportItemsCommand } from './report-item.commands'
import { AddReportItemsHandler } from './report-item.handlers'

const list = (world: ReturnType<typeof notificationWorld>, userId: string) =>
    new ListNotificationsHandler(...world.deps).execute(new ListNotificationsQuery(userId, null, 50))

describe('AddReportItemsHandler (D-112, D-113, D-264)', () => {
    it('gives each moderator a reports_pending item of the server, naming no one, unread', async () => {
        const world = notificationWorld()

        await new AddReportItemsHandler(...world.deps).execute(
            new AddReportItemsCommand(
                { type: 'reports_pending', serverId: 'ot', serverName: 'Ôn thi', channelId: null, report: null },
                ['an', 'chi']
            )
        )

        expect(world.rows.map((row) => [row.userId, row.type, row.serverId, row.channelId, row.actorId])).toEqual([
            ['an', 'reports_pending', 'ot', null, null],
            ['chi', 'reports_pending', 'ot', null, null]
        ])
        const [created] = world.published(NotificationsCreatedEvent) as NotificationsCreatedEvent[]
        expect(created!.items.map((item) => item.userId)).toEqual(['an', 'chi'])
        expect(created!.items[0]!.notification).toMatchObject({
            type: 'reports_pending',
            server: { name: 'Ôn thi' },
            report: null,
            readAt: null
        })
        expect((await list(world, 'an')).unreadCount).toBe(1)
    })

    it("tells the one who reported a message that it was reviewed: whose, and in the message's channel", async () => {
        const world = notificationWorld()

        await new AddReportItemsHandler(...world.deps).execute(
            new AddReportItemsCommand(
                {
                    type: 'report_reviewed',
                    serverId: 'ot',
                    serverName: 'Ôn thi',
                    channelId: 'hoi-dap',
                    report: { target: 'message', personName: 'Khánh' }
                },
                ['binh']
            )
        )

        const { items } = await list(world, 'binh')
        expect(items).toHaveLength(1)
        expect(items[0]).toMatchObject({
            type: 'report_reviewed',
            channelId: 'hoi-dap',
            actor: null,
            server: { name: 'Ôn thi', action: null },
            report: { target: 'message', personName: 'Khánh' }
        })
    })

    it("shows a profile's reviewed item only while one is still in the server; one gone for good gets none", async () => {
        const world = notificationWorld()
        world.deletedAccounts.add('chi')

        await new AddReportItemsHandler(...world.deps).execute(
            new AddReportItemsCommand(
                {
                    type: 'report_reviewed',
                    serverId: 'ot',
                    serverName: 'Ôn thi',
                    channelId: null,
                    report: { target: 'profile', personName: 'Lan' }
                },
                ['binh', 'chi']
            )
        )

        expect(world.rows.map((row) => row.userId)).toEqual(['binh'])
        expect((await list(world, 'binh')).items).toHaveLength(1)
        world.servers.ot = world.servers.ot!.filter((id) => id !== 'binh')
        expect((await list(world, 'binh')).items).toHaveLength(0)
    })

    it('writes nothing for no one', async () => {
        const world = notificationWorld()

        await new AddReportItemsHandler(...world.deps).execute(
            new AddReportItemsCommand(
                { type: 'reports_pending', serverId: 'ot', serverName: 'Ôn thi', channelId: null, report: null },
                []
            )
        )

        expect(world.rows).toEqual([])
        expect(world.eventBus.publish).not.toHaveBeenCalled()
    })
})
