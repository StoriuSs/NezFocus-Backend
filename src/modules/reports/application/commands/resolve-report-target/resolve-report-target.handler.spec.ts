import { CommandBus } from '@nestjs/cqrs'
import { DeleteMessageCommand } from '@/modules/messaging'
import { BanMemberCommand, TimeoutMemberCommand } from '@/modules/servers'
import { DomainError } from '@/shared/domain'
import {
    ReportAlreadyResolvedError,
    ReportForbiddenError,
    ReportTargetNotFoundError,
    ReportTargetRecord
} from '../../../domain'
import { reportWorld, SOLD } from '../../report-test-world.shared-spec'
import { ResolveReportTargetCommand } from './resolve-report-target.command'
import { ResolveReportTargetHandler } from './resolve-report-target.handler'

class RefusedError extends DomainError {
    readonly kind = 'forbidden'
    readonly errorKey = 'FORBIDDEN'
}
class GoneError extends DomainError {
    readonly kind = 'not_found'
    readonly errorKey = 'NOT_FOUND'
}

const target = (over: Partial<ReportTargetRecord> = {}): ReportTargetRecord => ({
    id: 't1',
    serverId: 'ot',
    kind: 'message',
    userId: 'khanh',
    channelId: 'hoi-dap',
    messageId: SOLD.id,
    snapshot: {
        kind: 'message',
        author: { id: 'khanh', username: 'khanh', displayName: 'Khánh', avatarKey: null, avatarSourceKey: null },
        content: SOLD.content,
        mentionUsers: [],
        files: [],
        createdAt: SOLD.createdAt,
        editedAt: null
    },
    status: 'open',
    resolvedById: null,
    resolvedAt: null,
    resolution: null,
    createdAt: new Date('2026-10-18T13:07:00Z'),
    reports: [
        { id: 'r1', reporterId: 'phong', reason: 'cheating', description: null, createdAt: new Date() },
        { id: 'r2', reporterId: 'lan', reason: 'scam', description: null, createdAt: new Date() }
    ],
    ...over
})

function setUp(found: ReportTargetRecord | null = target()) {
    const world = reportWorld()
    world.reports.findTarget.mockResolvedValue(found)
    const commandBus = { execute: jest.fn(async (_command: unknown) => undefined) }
    const handler = new ResolveReportTargetHandler(
        world.reports,
        world.checker,
        world.membership,
        world.channels,
        world.notifier,
        commandBus as unknown as CommandBus,
        world.events
    )
    const resolve = (actorId: string, actions: ConstructorParameters<typeof ResolveReportTargetCommand>[2]) =>
        handler.execute(new ResolveReportTargetCommand(actorId, 't1', actions, 'Bán đề'))
    return { world, commandBus, resolve }
}

describe('ResolveReportTargetHandler (REQ-SAFE-01, D-260, D-264)', () => {
    it("times out the person first, then deletes the message, through servers' and messaging's commands", async () => {
        const { world, commandBus, resolve } = setUp()

        const done = await resolve('binh', [{ type: 'delete_message' }, { type: 'timeout', seconds: 3600 }])

        expect(commandBus.execute.mock.calls.map(([command]) => command)).toEqual([
            new TimeoutMemberCommand('binh', 'ot', 'khanh', 3600, 'Bán đề'),
            new DeleteMessageCommand('binh', SOLD.id)
        ])
        expect(world.reports.claim).toHaveBeenCalledWith(
            't1',
            'binh',
            { via: 'report', actions: [{ type: 'delete_message' }, { type: 'timeout', seconds: 3600 }] },
            expect.any(Date)
        )
        expect(done).toEqual({
            status: 'actioned',
            actions: [{ type: 'delete_message' }, { type: 'timeout', seconds: 3600 }]
        })
    })

    it('tells each reporter still in the server it was reviewed, naming the person as reported (R6)', async () => {
        const { world, resolve } = setUp()

        await resolve('binh', [{ type: 'ignore' }])

        // Lan is not in the server any more: no item for her.
        expect(world.notifier.reportReviewed).toHaveBeenCalledWith(
            {
                serverId: 'ot',
                serverName: 'Ôn thi Giải tích 2',
                channelId: 'hoi-dap',
                target: 'message',
                personName: 'Khánh'
            },
            ['phong']
        )
    })

    it('opens it again and answers the refusal when what is done to the person is refused', async () => {
        const { world, commandBus, resolve } = setUp()
        commandBus.execute.mockRejectedValueOnce(new RefusedError('no BAN_MEMBERS'))

        await expect(resolve('binh', [{ type: 'ban', deleteMessageDays: 0 }])).rejects.toBeInstanceOf(RefusedError)

        expect(commandBus.execute.mock.calls[0]![0]).toBeInstanceOf(BanMemberCommand)
        expect(world.reports.release).toHaveBeenCalledWith('t1', 'binh')
        expect(world.notifier.reportReviewed).not.toHaveBeenCalled()
    })

    it('keeps the deletion done when its author deleted the message meanwhile', async () => {
        const { world, commandBus, resolve } = setUp()
        commandBus.execute.mockRejectedValueOnce(new GoneError('gone'))

        const done = await resolve('binh', [{ type: 'delete_message' }])

        expect(done.actions).toEqual([{ type: 'delete_message' }])
        expect(world.reports.release).not.toHaveBeenCalled()
        expect(world.reports.settle).not.toHaveBeenCalled()
    })

    it('leaves the deletion out when it is refused after the person was dealt with', async () => {
        const { world, commandBus, resolve } = setUp()
        commandBus.execute.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new RefusedError('timed out'))

        const done = await resolve('binh', [{ type: 'delete_message' }, { type: 'kick' }])

        expect(done).toEqual({ status: 'actioned', actions: [{ type: 'kick' }] })
        expect(world.reports.settle).toHaveBeenCalledWith('t1', { via: 'report', actions: [{ type: 'kick' }] })
    })

    it('answers the second moderator with who was first and what they did', async () => {
        const first = target({
            status: 'actioned',
            resolvedById: 'an',
            resolvedAt: new Date('2026-10-18T14:46:00Z'),
            resolution: { via: 'channel', actions: [{ type: 'delete_message' }] }
        })
        const { world, resolve } = setUp()
        world.reports.claim.mockResolvedValue({ kind: 'closed', target: first })

        const late = await resolve('binh', [{ type: 'ignore' }]).catch((error: unknown) => error)

        expect(late).toBeInstanceOf(ReportAlreadyResolvedError)
        expect((late as ReportAlreadyResolvedError).details).toEqual({
            resolvedById: 'an',
            resolvedAt: '2026-10-18T14:46:00.000Z',
            via: 'channel',
            actions: [{ type: 'delete_message' }]
        })
    })

    it('hides a target from who does not see it: about themselves, or not receiving reports', async () => {
        const { resolve } = setUp(target({ userId: 'binh' }))
        await expect(resolve('binh', [{ type: 'ignore' }])).rejects.toBeInstanceOf(ReportTargetNotFoundError)
        await expect(setUp().resolve('chi', [{ type: 'ignore' }])).rejects.toBeInstanceOf(ReportTargetNotFoundError)
    })

    it('lets no one timed out handle it, though they still see it (D-264)', async () => {
        const { world, resolve } = setUp()
        world.checker.access.mockImplementation(async (_serverId: string, userId: string) => ({
            server: (await import('../../report-test-world.shared-spec')).SERVER,
            member: { userId, roleIds: ['lead'], timeoutUntil: new Date(Date.now() + 60_000) }
        }))

        await expect(resolve('binh', [{ type: 'ignore' }])).rejects.toBeInstanceOf(ReportForbiddenError)
    })

    it('opens it again when deleting the message alone is refused', async () => {
        const { world, commandBus, resolve } = setUp()
        commandBus.execute.mockRejectedValueOnce(new RefusedError('timed out'))

        await expect(resolve('binh', [{ type: 'delete_message' }])).rejects.toBeInstanceOf(RefusedError)

        expect(world.reports.release).toHaveBeenCalledWith('t1', 'binh')
    })

    it('stays closed when telling about it fails, saying so in the log', async () => {
        const { world, resolve } = setUp()
        world.membership.membersAmong.mockRejectedValueOnce(new Error('database down'))
        world.checker.access
            .mockImplementationOnce(world.checker.access.getMockImplementation()!)
            .mockImplementationOnce(async () => {
                throw new Error('cache down')
            })

        const done = await resolve('binh', [{ type: 'ignore' }])

        expect(done.status).toBe('dismissed')
        expect(world.reports.release).not.toHaveBeenCalled()
    })

    it('tells also who reported it while it was being claimed: the reports are read under the lock (D-264)', async () => {
        const { world, resolve } = setUp()
        const later = target({
            reports: [
                ...target().reports,
                { id: 'r3', reporterId: 'chi', reason: 'spam', description: null, createdAt: new Date() }
            ]
        })
        world.reports.claim.mockResolvedValue({ kind: 'claimed', target: later })

        await resolve('binh', [{ type: 'ignore' }])

        expect(world.notifier.reportReviewed.mock.calls[0]![1]).toEqual(['phong', 'chi'])
    })
})
