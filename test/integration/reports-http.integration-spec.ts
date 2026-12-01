import { randomUUID } from 'crypto'
import { NestExpressApplication } from '@nestjs/platform-express'
import request from 'supertest'
import { PrismaService } from '@/shared/infrastructure/persistence/database/prisma.service'
import { PERMISSION_CACHE, PermissionCachePort } from '@/modules/permissions'
import { REPORT_FILES, ReportFilesPort } from '@/modules/reports/application/ports'
import { REPORT_REPOSITORY, ReportRepositoryPort } from '@/modules/reports/domain'
import { bootApp, closeApp, completeAccount, FRONTEND, signInWithCode } from './helpers'
import { testClientIp } from './targets'

/** The storage of copies, in memory: what was copied where (D-259). */
class MemoryReportFiles implements ReportFilesPort {
    readonly files = new Map<string, string>()
    readonly present = new Set<string>()
    copy = async (from: string, to: string) => {
        if (!this.present.has(from)) return false
        this.files.set(to, from)
        return true
    }
    delete = async (key: string) => void this.files.delete(key)
}

/**
 * Reports through the whole app (REQ-SAFE-01, D-112 → D-114, D-259, D-264),
 * the SRS's acceptance one by one: who receives a report, once a wave; the
 * copy that outlives the message, files included; the day's 20; one
 * handling for two moderators; a deletion in the channel closing it; a
 * moderation elsewhere not.
 *
 * Requires Postgres, Redis and Mailpit: `pnpm test:services:up`, then `pnpm test:integration`.
 */
describe('Reports over HTTP (integration)', () => {
    const CLIENT_IP = testClientIp()
    const PREFIX = `itest-rep-${randomUUID().slice(0, 8)}`

    type Who = 'an' | 'binh' | 'chi' | 'dung' | 'khanh' | 'phong'
    let app: NestExpressApplication
    let prisma: PrismaService
    const files = new MemoryReportFiles()
    const users: Record<Who, { token: string; id: string }> = {} as never

    const api = () => request(app.getHttpServer())
    const anyone = (req: request.Test) => req.set('X-Forwarded-For', CLIENT_IP).set('Origin', FRONTEND)
    const as = (who: Who, req: request.Test) => anyone(req).set('Authorization', `Bearer ${users[who].token}`)
    const post = (path: string, body: object = {}, token?: string) => {
        const req = anyone(api().post(`/api/v1/${path}`))
        return (token ? req.set('Authorization', `Bearer ${token}`) : req).send(body)
    }
    const outcome = (res: request.Response) => [res.status, res.body.meta?.type]

    const report = (who: Who, body: object) =>
        as(who, api().post('/api/v1/reports')).set('Idempotency-Key', randomUUID()).send(body)
    const reportMessage = (who: Who, messageId: string, reason = 'scam', description?: string) =>
        report(who, { message_id: messageId, reason, ...(description && { description }) })
    const recipients = (who: Who, query: string) => as(who, api().get(`/api/v1/reports/recipients?${query}`))
    const open = async (who: Who, serverId: string) => {
        const res = await as(who, api().get(`/api/v1/servers/${serverId}/report-targets?status=open`))
        expect(res.status).toBe(200)
        return res.body.data.items as {
            id: string
            kind: string
            message: { content: string; files: { filename: string; url: string }[] } | null
            reports: { reason: string; description: string | null }[]
            now: { message: string | null; member: string }
            act: { timeout: boolean; kick: boolean; ban: boolean }
        }[]
    }
    const resolved = async (who: Who, serverId: string) =>
        (await as(who, api().get(`/api/v1/servers/${serverId}/report-targets?status=resolved`))).body.data
    const resolve = (who: Who, targetId: string, actions: object[], reason?: string) =>
        as(who, api().post(`/api/v1/report-targets/${targetId}/resolve`))
            .set('Idempotency-Key', randomUUID())
            .send({ actions, ...(reason && { reason }) })
    const items = async (who: Who, type: string) =>
        prisma.notification.findMany({ where: { userId: users[who].id, type: type as never } })

    async function signUp(who: Who, displayName: string) {
        const email = `${PREFIX}-${who}@example.test`
        const { accessToken } = await signInWithCode(post, email)
        await completeAccount(post, accessToken, 'Harbour-Lantern-42')
        const me = await anyone(api().get('/api/v1/users/me')).set('Authorization', `Bearer ${accessToken}`)
        await prisma.user.update({ where: { id: me.body.data.id }, data: { displayName } })
        users[who] = { token: accessToken, id: me.body.data.id }
    }

    /** Retries `check` until it passes, for what an event does after the answer (2 seconds at most). */
    async function eventually(check: () => Promise<void>) {
        for (let tries = 0; ; tries++) {
            try {
                return await check()
            } catch (error) {
                if (tries >= 20) throw error
                await new Promise((resolve) => setTimeout(resolve, 100))
            }
        }
    }

    /** A message written past the app (no send limit to wait out): its id. */
    const message = async (channelId: string, who: Who, content: string) =>
        (await prisma.message.create({ data: { channelId, authorId: users[who].id, content } })).id

    /**
     * An's Study Server: Bình holds Trưởng nhóm (MANAGE_MESSAGES, timeouts,
     * kicks; not bans), as An does; Chi, Dũng, Khánh and Phong are members.
     */
    async function studyServer() {
        const created = await as('an', api().post('/api/v1/servers'))
            .set('Idempotency-Key', randomUUID())
            .send({ name: 'Ôn thi Giải tích 2', template: 'study' })
        const serverId: string = created.body.data.id
        const lead = await prisma.role.findFirstOrThrow({ where: { serverId, name: 'Trưởng nhóm' } })
        const invite = await as('an', api().post(`/api/v1/servers/${serverId}/invites`))
            .set('Idempotency-Key', randomUUID())
            .send({ max_age_seconds: null, max_uses: null })
        for (const who of ['binh', 'chi', 'dung', 'khanh', 'phong'] as const) {
            expect((await as(who, api().post(`/api/v1/invites/${invite.body.data.code}/accept`))).status).toBe(200)
        }
        await prisma.memberRole.create({ data: { serverId, userId: users.binh.id, roleId: lead.id } })
        await app.get<PermissionCachePort>(PERMISSION_CACHE).memberChanged(serverId, users.binh.id)
        const hoiDap = await prisma.channel.findFirstOrThrow({ where: { serverId, name: 'hoi-dap' } })
        return { serverId, channelId: hoiDap.id, leadId: lead.id }
    }

    beforeAll(async () => {
        app = await bootApp((builder) => builder.overrideProvider(REPORT_FILES).useValue(files))
        prisma = app.get(PrismaService)
        await signUp('an', 'An')
        await signUp('binh', 'Bình')
        await signUp('chi', 'Chi')
        await signUp('dung', 'Dũng')
        await signUp('khanh', 'Khánh')
        await signUp('phong', 'Phong')
    })

    afterAll(async () => {
        const ids = Object.values(users).map((user) => user.id)
        await prisma?.attachment.deleteMany({ where: { uploaderId: { in: ids } } }).catch(() => undefined)
        await prisma?.server.deleteMany({ where: { ownerId: { in: ids } } }).catch(() => undefined)
        await prisma?.user.deleteMany({ where: { email: { startsWith: PREFIX } } }).catch(() => undefined)
        await closeApp(app)
    })

    afterEach(async () => {
        await prisma.server.deleteMany({ where: { ownerId: { in: Object.values(users).map((user) => user.id) } } })
    })

    it('reaches those who manage messages, one inbox item a wave, never the reported, never who reported', async () => {
        const { serverId, channelId } = await studyServer()
        const sold = await message(channelId, 'khanh', 'Bán đề thi giữa kỳ có đáp án 50k, ai cần inbox mình')

        expect((await recipients('phong', `message_id=${sold}`)).body.data).toEqual({ has_recipient: true })
        expect((await reportMessage('phong', sold, 'cheating')).status).toBe(201)
        expect((await reportMessage('chi', sold, 'scam', 'Đòi chuyển khoản trước')).status).toBe(201)
        // The same again while it waits (R9): nothing new.
        expect((await reportMessage('phong', sold, 'spam')).status).toBe(201)

        const [card] = await open('binh', serverId)
        expect(card!.reports.map((one) => one.reason)).toEqual(['cheating', 'scam'])
        expect(card!.message!.content).toBe('Bán đề thi giữa kỳ có đáp án 50k, ai cần inbox mình')
        // Bình times out and kicks; bans are not his.
        expect(card!.act).toEqual({ timeout: true, kick: true, ban: false })
        const body = JSON.stringify(
            await as('binh', api().get(`/api/v1/servers/${serverId}/report-targets?status=open`))
        )
        expect(body).not.toContain(users.phong.id)
        expect(body).not.toContain(users.chi.id)

        // One item a wave for each who receives it (D-113): the second report made none.
        expect(await items('an', 'reports_pending')).toHaveLength(1)
        expect(await items('binh', 'reports_pending')).toHaveLength(1)
        expect(await items('khanh', 'reports_pending')).toHaveLength(0)
        const counts = await as('an', api().get('/api/v1/me/report-counts'))
        expect(counts.body.data.items).toEqual([{ server_id: serverId, open: 1 }])
        expect((await as('chi', api().get('/api/v1/me/report-counts'))).body.data.items).toEqual([])
        expect(outcome(await as('chi', api().get(`/api/v1/servers/${serverId}/report-targets?status=open`)))).toEqual([
            403,
            'FORBIDDEN_ERROR'
        ])
    })

    it('gives each receiver one item a wave: two reports in a row make one, an emptied queue starts a new wave', async () => {
        const { serverId, channelId } = await studyServer()
        await reportMessage('phong', await message(channelId, 'khanh', 'Lừa đảo 1'))
        await reportMessage('chi', await message(channelId, 'khanh', 'Lừa đảo 2'))
        expect(await items('binh', 'reports_pending')).toHaveLength(1)

        for (const card of await open('binh', serverId)) {
            expect((await resolve('binh', card.id, [{ type: 'ignore' }])).status).toBe(200)
        }
        await reportMessage('phong', await message(channelId, 'khanh', 'Lừa đảo 3'))
        expect(await items('binh', 'reports_pending')).toHaveLength(2)
        expect(await items('an', 'reports_pending')).toHaveLength(2)
    })

    it("never shows one the reports about them, nor a private channel's to who cannot see it", async () => {
        const { serverId, channelId } = await studyServer()
        // Bình's own message: only An receives it.
        await reportMessage('phong', await message(channelId, 'binh', 'Ai cần đáp án ib'), 'cheating')
        expect(await open('binh', serverId)).toEqual([])
        expect(await open('an', serverId)).toHaveLength(1)

        // A channel only An sees (private, no role): Bình never sees what is reported in it.
        const secret = await prisma.channel.create({
            data: { serverId, type: 'text', name: 'bi-mat', nameKey: 'bi-mat', position: 99, isPrivate: true }
        })
        await app.get<PermissionCachePort>(PERMISSION_CACHE).serverChanged(serverId)
        const hidden = await message(secret.id, 'khanh', 'Tin trong kênh riêng')
        expect(outcome(await reportMessage('phong', hidden))).toEqual([404, 'NOT_FOUND_ERROR'])
        expect((await reportMessage('an', hidden)).status).toBe(201)
        expect(await open('binh', serverId)).toEqual([])
        expect(await open('an', serverId)).toHaveLength(2)
    })

    it('says no one would receive it, and refuses it, when no one but the reported manages messages', async () => {
        const { serverId, channelId, leadId } = await studyServer()
        await prisma.memberRole.delete({
            where: { serverId_userId_roleId: { serverId, userId: users.binh.id, roleId: leadId } }
        })
        await app.get<PermissionCachePort>(PERMISSION_CACHE).memberChanged(serverId, users.binh.id)
        const owners = await message(channelId, 'an', 'Tin của chủ server')

        expect((await recipients('phong', `message_id=${owners}`)).body.data).toEqual({ has_recipient: false })
        expect(outcome(await reportMessage('phong', owners))).toEqual([409, 'REPORT_NO_RECIPIENT'])
        // A profile: by the server and the person.
        expect(outcome(await report('phong', { server_id: serverId, user_id: users.an.id, reason: 'spam' }))).toEqual([
            409,
            'REPORT_NO_RECIPIENT'
        ])
    })

    it('checks the reason and the description, and refuses one own message', async () => {
        const { serverId, channelId } = await studyServer()
        const sold = await message(channelId, 'khanh', 'Bán đề')
        const refused = async (res: request.Response) => [res.status, res.body.meta?.type, res.body.data?.rule]

        expect(await refused(await reportMessage('phong', sold, 'other'))).toEqual([
            422,
            'VALIDATION_ERROR',
            'description_required'
        ])
        expect(await refused(await reportMessage('phong', sold, 'impersonation'))).toEqual([
            422,
            'VALIDATION_ERROR',
            'reason_invalid'
        ])
        expect(await refused(await reportMessage('khanh', sold))).toEqual([422, 'VALIDATION_ERROR', 'own_target'])
        expect(await refused(await reportMessage('phong', sold, 'other', 'x'.repeat(501)))).toEqual([
            422,
            'VALIDATION_ERROR',
            'description_too_long'
        ])
        expect(await open('an', serverId)).toEqual([])
    })

    it('takes 20 reports a day from one person, the 21st refused until their midnight', async () => {
        const { channelId } = await studyServer()
        for (let i = 0; i < 20; i++) {
            expect((await reportMessage('dung', await message(channelId, 'khanh', `Tin ${i}`))).status).toBe(201)
        }
        const late = await reportMessage('dung', await message(channelId, 'khanh', 'Tin 21'))
        expect([late.status, late.body.meta?.type, late.body.data?.reason]).toEqual([
            429,
            'RATE_LIMIT_EXCEEDED',
            'reports'
        ])
        expect(Number(late.headers['retry-after'])).toBeGreaterThan(0)
    })

    it('handles one thing once: deleted and timed out together, its copy and files kept, every reporter told', async () => {
        const { serverId, channelId } = await studyServer()
        const sold = await message(channelId, 'khanh', 'Đề giữa kỳ có đáp án, ai cần ib')
        const KEY = `attachments/${PREFIX}-de-1`
        files.present.add(KEY)
        const file = await prisma.attachment.create({
            data: {
                uploaderId: users.khanh.id,
                messageId: sold,
                position: 0,
                filename: 'de-1.jpg',
                size: 2048,
                contentType: 'image/jpeg',
                storageKey: KEY,
                completedAt: new Date()
            }
        })
        await reportMessage('phong', sold, 'cheating')
        await reportMessage('chi', sold, 'scam')
        const [card] = await open('binh', serverId)
        expect(card!.message!.files.map((file) => file.filename)).toEqual(['de-1.jpg'])
        // Copied once, under the target (D-259); the author has no picture to copy.
        expect([...files.files.entries()]).toEqual([[`reports/${card!.id}/${file.id}`, KEY]])

        const done = await resolve(
            'binh',
            card!.id,
            [{ type: 'timeout', seconds: 3600 }, { type: 'delete_message' }],
            'Bán đề'
        )
        expect(done.status).toBe(200)
        expect(done.body.data).toEqual({
            status: 'actioned',
            actions: [{ type: 'delete_message' }, { type: 'timeout', seconds: 3600 }]
        })
        expect((await prisma.message.findUniqueOrThrow({ where: { id: sold } })).deletedAt).not.toBeNull()
        const khanh = await prisma.member.findUniqueOrThrow({
            where: { serverId_userId: { serverId, userId: users.khanh.id } }
        })
        expect(khanh.timeoutUntil!.getTime()).toBeGreaterThan(Date.now())

        // A second moderator: told who was first, with what.
        const late = await resolve('an', card!.id, [{ type: 'ignore' }])
        expect([late.status, late.body.meta?.type, late.body.data?.resolved_by_id]).toEqual([
            409,
            'REPORT_ALREADY_RESOLVED',
            users.binh.id
        ])

        // The copy outlives the message, its file too.
        const handled = await resolved('an', serverId)
        expect(handled.total).toBe(1)
        expect(handled.items[0]).toMatchObject({
            status: 'actioned',
            message: { content: 'Đề giữa kỳ có đáp án, ai cần ib', files: [{ filename: 'de-1.jpg' }] },
            now: { message: 'deleted', member: 'timed_out' },
            resolution: { by: { id: users.binh.id }, via: 'report' }
        })
        for (const who of ['phong', 'chi'] as const) {
            const [reviewed] = await items(who, 'report_reviewed')
            expect(reviewed).toMatchObject({ serverId, channelId, data: { target: 'message', personName: 'Khánh' } })
        }
        expect(await open('binh', serverId)).toEqual([])
    })

    it('gives a refused handling back into the open target a new report opened meanwhile, no report lost (D-264)', async () => {
        const { serverId, channelId } = await studyServer()
        const spam = await message(channelId, 'khanh', 'Spam')
        await reportMessage('phong', spam, 'spam')
        const [first] = await open('binh', serverId)
        const repository = app.get<ReportRepositoryPort>(REPORT_REPOSITORY)

        // Bình's handling holds it; meanwhile Chi and Phong report the message again: a new target.
        expect(
            (
                await repository.claim(
                    first!.id,
                    users.binh.id,
                    { via: 'report', actions: [{ type: 'kick' }] },
                    new Date()
                )
            ).kind
        ).toBe('claimed')
        await reportMessage('chi', spam, 'scam')
        await reportMessage('phong', spam, 'spam')
        // Then the kick is refused: the first target goes back to wait, into the new one.
        await repository.release(first!.id, users.binh.id)

        const waiting = await open('binh', serverId)
        expect(waiting).toHaveLength(1)
        expect(waiting[0]!.reports.map((one) => one.reason).sort()).toEqual(['scam', 'spam'])
        expect(await prisma.report.count({ where: { target: { messageId: spam } } })).toBe(2)
    })

    it('opens the thing again when what is done to the person is refused', async () => {
        const { serverId, channelId } = await studyServer()
        await reportMessage('phong', await message(channelId, 'khanh', 'Spam'), 'spam')
        const [card] = await open('binh', serverId)

        // Bình may not ban (Trưởng nhóm).
        expect(outcome(await resolve('binh', card!.id, [{ type: 'ban', delete_message_days: 0 }]))).toEqual([
            403,
            'FORBIDDEN_ERROR'
        ])
        expect(await open('binh', serverId)).toHaveLength(1)
        expect(await items('phong', 'report_reviewed')).toHaveLength(0)
    })

    it('closes the reports of a message a moderator deletes in its channel, not of one its author deletes', async () => {
        const { serverId, channelId } = await studyServer()
        const first = await message(channelId, 'khanh', 'Lừa đảo 1')
        const second = await message(channelId, 'khanh', 'Lừa đảo 2')
        await reportMessage('phong', first)
        await reportMessage('phong', second)

        expect((await as('khanh', api().delete(`/api/v1/messages/${first}`))).status).toBe(200)
        expect((await as('binh', api().delete(`/api/v1/messages/${second}`))).status).toBe(200)

        // The event is heard after the answer.
        await eventually(async () => expect(await items('phong', 'report_reviewed')).toHaveLength(1))
        const waiting = await open('an', serverId)
        expect(waiting).toHaveLength(1)
        expect(waiting[0]!.now.message).toBe('deleted')
        const handled = await resolved('an', serverId)
        expect(handled.items[0]).toMatchObject({
            resolution: { by: { id: users.binh.id }, via: 'channel', actions: [{ type: 'delete_message' }] }
        })
        expect(await items('phong', 'report_reviewed')).toHaveLength(1)
    })

    it('keeps waiting a profile report of someone banned from the members page', async () => {
        const { serverId } = await studyServer()
        expect(
            (await report('phong', { server_id: serverId, user_id: users.khanh.id, reason: 'impersonation' })).status
        ).toBe(201)

        expect((await as('an', api().put(`/api/v1/servers/${serverId}/bans/${users.khanh.id}`)).send({})).status).toBe(
            200
        )

        const [card] = await open('an', serverId)
        expect(card).toMatchObject({ kind: 'profile', now: { member: 'left' }, act: { ban: false } })
    })
})
