import { ReportForbiddenError, ReportTargetNotFoundError, ReportTargetRecord } from '../../../domain'
import { reportWorld, SOLD } from '../../report-test-world.shared-spec'
import { ListReportTargetsQuery, OPEN_PAGE_SIZE } from './list-report-targets.query'
import { ListReportTargetsHandler } from './list-report-targets.handler'

const record = (over: Partial<ReportTargetRecord> = {}): ReportTargetRecord => ({
    id: 't1',
    serverId: 'ot',
    kind: 'message',
    userId: 'khanh',
    channelId: 'hoi-dap',
    messageId: SOLD.id,
    snapshot: {
        kind: 'message',
        author: {
            id: 'khanh',
            username: 'khanh',
            displayName: 'Khánh',
            avatarKey: 'reports/t1/avatar',
            avatarSourceKey: 'avatars/khanh.png'
        },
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
    reports: [{ id: 'r1', reporterId: 'phong', reason: 'cheating', description: null, createdAt: new Date() }],
    ...over
})

describe('ListReportTargetsHandler (spec 04 S-SET-08, D-260)', () => {
    const list = (world: ReturnType<typeof reportWorld>, viewerId: string, status: 'open' | 'resolved' = 'open') =>
        new ListReportTargetsHandler(world.reports, world.checker, world.reported, world.users).execute(
            new ListReportTargetsQuery(
                viewerId,
                'ot',
                status === 'open' ? { status, afterId: null } : { status, page: 1, limit: 1 }
            )
        )

    it('answers NOT_FOUND to who is not in the server, FORBIDDEN to who receives no reports', async () => {
        const world = reportWorld()
        await expect(list(world, 'lan')).rejects.toBeInstanceOf(ReportTargetNotFoundError)
        await expect(list(world, 'chi')).rejects.toBeInstanceOf(ReportForbiddenError)
    })

    it('shows the open ones as cards: the copy, what became of it, what the viewer may do', async () => {
        const world = reportWorld()
        world.reports.openPage.mockResolvedValue({ items: [record()], more: true })
        world.messages.delete(SOLD.id)

        const page = await list(world, 'binh')

        expect(world.reports.openPage).toHaveBeenCalledWith(
            'ot',
            expect.objectContaining({ userId: 'binh' }),
            null,
            OPEN_PAGE_SIZE
        )
        expect(page.hasMore).toBe(true)
        expect(page.total).toBeNull()
        expect(page.items[0]).toMatchObject({
            id: 't1',
            person: { id: 'khanh', displayName: 'Khánh', avatarUrl: 'https://storage.test/reports/t1/avatar' },
            message: { content: SOLD.content, files: [] },
            bio: null,
            reports: [{ id: 'r1', reason: 'cheating' }],
            now: {
                message: 'deleted',
                member: 'present',
                timeoutUntil: null,
                profileChanged: false,
                displayName: 'Khanh'
            },
            // Bình times out and kicks; he does not ban.
            act: { timeout: true, kick: true, ban: false },
            resolution: null
        })
    })

    it('says a profile changed, a person who left, and who handled a closed one', async () => {
        const world = reportWorld()
        world.members.delete('chi')
        world.reports.closedPage.mockResolvedValue({
            items: [
                record({
                    kind: 'profile',
                    userId: 'chi',
                    channelId: null,
                    messageId: null,
                    snapshot: {
                        kind: 'profile',
                        person: {
                            id: 'chi',
                            username: 'chi',
                            displayName: 'Chi cũ',
                            avatarKey: null,
                            avatarSourceKey: 'avatars/chi.png'
                        },
                        bio: 'Bio of chi'
                    },
                    status: 'dismissed',
                    resolvedById: 'an',
                    resolvedAt: new Date('2026-10-17T14:05:00Z'),
                    resolution: { via: 'report', actions: [{ type: 'ignore' }] }
                })
            ],
            total: 3
        })

        const page = await list(world, 'binh', 'resolved')

        expect(page).toMatchObject({ hasMore: true, total: 3 })
        expect(page.items[0]).toMatchObject({
            kind: 'profile',
            message: null,
            bio: 'Bio of chi',
            now: { message: null, member: 'left', profileChanged: true, displayName: 'Chi' },
            act: { timeout: false, kick: false, ban: false },
            resolution: { by: { id: 'an', displayName: 'An' }, via: 'report', actions: [{ type: 'ignore' }] }
        })
    })
})
