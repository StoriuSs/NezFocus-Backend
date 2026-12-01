import { reportWorld, SOLD } from '../../report-test-world.shared-spec'
import { GetReportRecipientsQuery } from './get-report-recipients.query'
import { GetReportRecipientsHandler } from './get-report-recipients.handler'

describe('GetReportRecipientsHandler (D-113)', () => {
    const ask = (world: ReturnType<typeof reportWorld>, reporterId: string) =>
        new GetReportRecipientsHandler(
            world.checker,
            world.membership,
            world.channels,
            world.reported,
            world.users
        ).execute(new GetReportRecipientsQuery(reporterId, { kind: 'message', messageId: SOLD.id }))

    it('says whether anyone would receive it, never who', async () => {
        const world = reportWorld()
        expect(await ask(world, 'phong')).toEqual({ hasRecipient: true })
        world.members.set('binh', [])
        world.messages.set(SOLD.id, { ...SOLD, author: { ...SOLD.author!, id: 'an' } })
        expect(await ask(world, 'phong')).toEqual({ hasRecipient: false })
    })
})
