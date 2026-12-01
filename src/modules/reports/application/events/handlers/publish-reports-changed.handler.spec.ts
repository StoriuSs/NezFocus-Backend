import { ReportsChangedEvent } from '../reports-changed.event'
import { PublishReportsChangedHandler } from './publish-reports-changed.handler'

describe('PublishReportsChangedHandler (SRS 5.2)', () => {
    it('tells each person once, by their own room, only the server', () => {
        const publisher = { toUser: jest.fn() }
        new PublishReportsChangedHandler(publisher as never).handle(new ReportsChangedEvent('ot', ['an', 'binh', 'an']))
        expect(publisher.toUser.mock.calls).toEqual([
            ['an', 'report.changed', { serverId: 'ot' }],
            ['binh', 'report.changed', { serverId: 'ot' }]
        ])
    })
})
