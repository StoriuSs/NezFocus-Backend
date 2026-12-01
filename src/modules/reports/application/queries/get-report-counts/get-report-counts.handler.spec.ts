import { reportWorld } from '../../report-test-world.shared-spec'
import { GetReportCountsQuery } from './get-report-counts.query'
import { GetReportCountsHandler } from './get-report-counts.handler'

describe('GetReportCountsHandler (D-260)', () => {
    it('counts, per server with an open target, what the person sees there; none where they receive none', async () => {
        const world = reportWorld()
        const handler = () => new GetReportCountsHandler(world.reports, world.checker, world.membership)
        world.membership.serverIdsOf = jest.fn(async () => ['ot', 'cu'])
        world.reports.serversWithOpen.mockResolvedValue(['ot'])
        world.reports.countOpen.mockResolvedValue(2)

        expect(await handler().execute(new GetReportCountsQuery('binh'))).toEqual([{ serverId: 'ot', open: 2 }])
        expect(world.reports.countOpen.mock.calls[0]![1]).toEqual({ userId: 'binh', channelIds: ['hoi-dap'] })
        // Chi receives none: not counted.
        expect(await handler().execute(new GetReportCountsQuery('chi'))).toEqual([])
    })
})
