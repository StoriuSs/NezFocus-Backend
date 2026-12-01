import { ReportLimitError, ReportNoRecipientError, ReportRuleError, ReportTargetNotFoundError } from '../../../domain'
import { LimitsUnavailableError } from '@/shared/domain'
import { ReportsChangedEvent } from '../../events/reports-changed.event'
import { reportWorld, SOLD } from '../../report-test-world.shared-spec'
import { CreateReportCommand } from './create-report.command'
import { CreateReportHandler } from './create-report.handler'

const handlerOf = (world: ReturnType<typeof reportWorld>) =>
    new CreateReportHandler(
        world.reports,
        world.checker,
        world.membership,
        world.channels,
        world.reported,
        world.users,
        world.limit,
        world.files,
        world.notifier,
        world.events
    )

const reportSold = (reporterId = 'phong', reason: 'scam' | 'other' = 'scam', description: string | null = null) =>
    new CreateReportCommand(reporterId, { kind: 'message', messageId: SOLD.id }, reason, description)

describe('CreateReportHandler (REQ-SAFE-01, D-112, D-113, D-259)', () => {
    it('opens a target with a copy of the message, its file, thumbnail and author picture under reports/<id>/', async () => {
        const world = reportWorld()

        await handlerOf(world).execute(reportSold())

        const [, , target, report] = world.reports.report.mock.calls[0]!
        expect(report).toEqual({ reporterId: 'phong', reason: 'scam', description: null })
        expect(target).toMatchObject({ serverId: 'ot', kind: 'message', userId: 'khanh', channelId: 'hoi-dap' })
        const id = target.id as string
        expect([...world.copied.entries()].sort()).toEqual([
            [`reports/${id}/avatar`, 'avatars/khanh.png'],
            [`reports/${id}/f1`, 'attachments/f1'],
            [`reports/${id}/f1-thumb`, 'attachments/thumb-f1.webp']
        ])
        expect(target.snapshot).toMatchObject({
            kind: 'message',
            content: SOLD.content,
            author: { id: 'khanh', avatarKey: `reports/${id}/avatar`, avatarSourceKey: 'avatars/khanh.png' },
            files: [{ storageKey: `reports/${id}/f1`, thumbnailKey: `reports/${id}/f1-thumb` }]
        })
        expect(target.fileKeys).toHaveLength(3)
    })

    it('tells the receivers who saw no report before, once, and every receiver that the queue changed (D-113)', async () => {
        const world = reportWorld()

        await handlerOf(world).execute(reportSold())

        expect(world.notifier.reportsPending).toHaveBeenCalledWith(
            { serverId: 'ot', serverName: 'Ôn thi Giải tích 2' },
            ['an', 'binh']
        )
        // Receivers: Bình (Trưởng nhóm) and An (owner); never Khánh, whom it is about.
        const receivers = world.reports.report.mock.calls[0]![4].map((one: { userId: string }) => one.userId)
        expect(receivers.sort()).toEqual(['an', 'binh'])
        expect(world.events.publish).toHaveBeenCalledWith(expect.any(ReportsChangedEvent))
    })

    it('adds to the open target without copying anything again', async () => {
        const world = reportWorld()
        world.reports.openTargetOf.mockResolvedValue({ id: 't1', reporterIds: ['chi'] })
        world.outcome.next.push({ kind: 'added', targetId: 't1' })

        await handlerOf(world).execute(reportSold())

        expect(world.reports.report.mock.calls[0]![2]).toBeNull()
        expect(world.files.copy).not.toHaveBeenCalled()
        expect(world.notifier.reportsPending).not.toHaveBeenCalled()
    })

    it('copies after all when the open target closed meanwhile', async () => {
        const world = reportWorld()
        world.reports.openTargetOf.mockResolvedValue({ id: 't1', reporterIds: ['chi'] })
        world.outcome.next.push({ kind: 'gone' })

        await handlerOf(world).execute(reportSold())

        expect(world.reports.report).toHaveBeenCalledTimes(2)
        expect(world.reports.report.mock.calls[1]![2]).toMatchObject({ kind: 'message' })
        expect(world.copied.size).toBe(3)
    })

    it('takes nothing new from one who reported it while it waits, not counted (R9)', async () => {
        const world = reportWorld()
        world.reports.openTargetOf.mockResolvedValue({ id: 't1', reporterIds: ['phong'] })

        await handlerOf(world).execute(reportSold())

        expect(world.limit.hit).not.toHaveBeenCalled()
        expect(world.reports.report).not.toHaveBeenCalled()
    })

    it('gives back the count and deletes the copies when the write finds it reported already (a race)', async () => {
        const world = reportWorld()
        world.outcome.next.push({ kind: 'duplicate', targetId: 't1' })

        await handlerOf(world).execute(reportSold())

        expect(world.hits()).toBe(0)
        expect(world.copied.size).toBe(0)
        expect(world.events.publish).not.toHaveBeenCalled()
    })

    it("refuses the 21st of the day, until the reporter's midnight, the count given back", async () => {
        const world = reportWorld()
        for (let i = 0; i < 20; i++) await world.limit.hit()

        const refused = await handlerOf(world)
            .execute(reportSold())
            .catch((error: unknown) => error)

        expect(refused).toBeInstanceOf(ReportLimitError)
        expect(world.hits()).toBe(20)
        expect(world.files.copy).not.toHaveBeenCalled()
    })

    it('refuses when no one would receive it (D-113), before counting', async () => {
        const world = reportWorld()
        world.members.set('binh', [])
        world.messages.set('m-an', { ...SOLD, id: 'm-an', author: { ...SOLD.author!, id: 'an' } })

        await expect(
            handlerOf(world).execute(
                new CreateReportCommand('phong', { kind: 'message', messageId: 'm-an' }, 'scam', null)
            )
        ).rejects.toBeInstanceOf(ReportNoRecipientError)
        expect(world.limit.hit).not.toHaveBeenCalled()
    })

    it("answers NOT_FOUND for a message one cannot see, a DM's, a deleted one; refuses one's own", async () => {
        const world = reportWorld()
        world.messages.set('m-secret', { ...SOLD, id: 'm-secret', channelId: 'bi-mat' })
        world.messages.set('m-dm', { ...SOLD, id: 'm-dm', channelId: 'dm-1' })
        const report = (reporterId: string, messageId: string) =>
            handlerOf(world).execute(new CreateReportCommand(reporterId, { kind: 'message', messageId }, 'scam', null))

        await expect(report('phong', 'm-secret')).rejects.toBeInstanceOf(ReportTargetNotFoundError)
        await expect(report('phong', 'm-dm')).rejects.toBeInstanceOf(ReportTargetNotFoundError)
        await expect(report('phong', 'gone')).rejects.toBeInstanceOf(ReportTargetNotFoundError)
        await expect(report('khanh', SOLD.id)).rejects.toBeInstanceOf(ReportRuleError)
    })

    it('copies a profile: the name, the picture and the bio', async () => {
        const world = reportWorld()

        await handlerOf(world).execute(
            new CreateReportCommand('phong', { kind: 'profile', serverId: 'ot', userId: 'chi' }, 'impersonation', null)
        )

        const target = world.reports.report.mock.calls[0]![2]
        expect(target).toMatchObject({ kind: 'profile', userId: 'chi', channelId: null, messageId: null })
        expect(target.snapshot).toEqual({
            kind: 'profile',
            person: {
                id: 'chi',
                username: 'chi',
                displayName: 'Chi',
                avatarKey: `reports/${target.id}/avatar`,
                avatarSourceKey: 'avatars/chi.png'
            },
            bio: 'Bio of chi'
        })
    })

    it('deletes the copies and gives the count back when the write fails', async () => {
        const world = reportWorld()
        world.reports.report.mockRejectedValueOnce(new Error('database down'))

        await expect(handlerOf(world).execute(reportSold())).rejects.toThrow('database down')

        expect(world.copied.size).toBe(0)
        expect(world.hits()).toBe(0)
    })

    it('keeps the report when its inbox items cannot be written, saying so in the log', async () => {
        const world = reportWorld()
        world.notifier.reportsPending.mockRejectedValueOnce(new Error('inbox down'))

        await handlerOf(world).execute(reportSold())

        expect(world.copied.size).toBe(3)
        expect(world.events.publish).toHaveBeenCalledWith(expect.any(ReportsChangedEvent))
    })

    it('lets the report through while the limits cannot be read, as a message goes', async () => {
        const world = reportWorld()
        world.limit.hit.mockRejectedValueOnce(new LimitsUnavailableError())

        await handlerOf(world).execute(reportSold())

        expect(world.reports.report).toHaveBeenCalled()
    })
})
