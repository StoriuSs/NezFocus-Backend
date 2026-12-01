import { createHash, randomUUID } from 'crypto'
import { createServer, IncomingMessage, Server, ServerResponse } from 'http'
import { AddressInfo } from 'net'
import { NestExpressApplication } from '@nestjs/platform-express'
import request from 'supertest'
import { io, Socket } from 'socket.io-client'
import sharp from 'sharp'
import { LINK_PREVIEWS, LinkPreviewsPort } from '@/modules/messaging/application'
import { Network, PUBLIC_NETWORK } from '@/modules/messaging/infrastructure'
import { PrismaService } from '@/shared/infrastructure/persistence/database/prisma.service'
import { bootApp, closeApp, completeAccount, FRONTEND, signInWithCode } from './helpers'
import { testClientIp } from './targets'

/**
 * Link previews through the whole app (REQ-MSG-11, D-116, D-266): the message
 * goes at once, its cards come over `message.updated` from the job, with
 * their pictures in NezFocus's storage; an edit keeps and drops cards; who
 * may take one away; the daily clean-up of pictures. A local server stands
 * in for the outside site: the test's network lets only its address through
 * (as the internet's lets only public ones) and leads `tailieu.test` to it.
 *
 * Requires Postgres, Redis, Mailpit and the storage: `pnpm test:services:up`, then `pnpm test:integration`.
 */
describe('Link previews (integration)', () => {
    const CLIENT_IP = testClientIp()
    const PREFIX = `itest-embed-${randomUUID().slice(0, 8)}`
    const PASSWORD = 'Harbour-Lantern-42'
    type Who = 'an' | 'binh' | 'chi'

    let app: NestExpressApplication
    let prisma: PrismaService
    let socketUrl: string
    let site: Server
    let sitePort: number
    let picture: Buffer
    const hits: string[] = []
    const users = {} as Record<Who, { token: string; id: string }>
    const opened: Socket[] = []
    let serverId: string
    let channelId: string

    const network: Network = {
        resolve: async (host) => [{ address: host === 'noi-bo.test' ? '10.0.0.5' : '127.0.0.1', family: 4 }],
        allowed: (address) => address === '127.0.0.1',
        anyPort: true
    }
    const at = (path: string, host = 'tailieu.test') => `http://${host}:${sitePort}${path}`

    const api = () => request(app.getHttpServer())
    const anyone = (req: request.Test) => req.set('X-Forwarded-For', CLIENT_IP).set('Origin', FRONTEND)
    const as = (who: Who, req: request.Test) => anyone(req).set('Authorization', `Bearer ${users[who].token}`)
    const post = (path: string, body: object = {}, token?: string) => {
        const req = anyone(api().post(`/api/v1/${path}`))
        return (token ? req.set('Authorization', `Bearer ${token}`) : req).send(body)
    }
    const outcome = (res: request.Response) => [res.status, res.body.meta?.type]
    const send = (who: Who, content: string) =>
        as(who, api().post(`/api/v1/channels/${channelId}/messages`))
            .set('Idempotency-Key', randomUUID())
            .send({ content, nonce: randomUUID() })
    const edit = (who: Who, messageId: string, content: string) =>
        as(who, api().patch(`/api/v1/messages/${messageId}`)).send({ content })
    const removeEmbed = (who: Who, messageId: string, index: number) =>
        as(who, api().delete(`/api/v1/messages/${messageId}/embeds/${index}`))

    /** The message's cards as history shows them, once `ready` says they are there (the job runs on its own). */
    async function embedsOf(messageId: string, ready: (embeds: Record<string, unknown>[]) => boolean) {
        for (let attempt = 0; attempt < 50; attempt++) {
            const res = await as('binh', api().get(`/api/v1/channels/${channelId}/messages?around=${messageId}`))
            const message = res.body.data.items.find((item: { id: string }) => item.id === messageId)
            if (ready(message.embeds)) return message.embeds as Record<string, unknown>[]
            await new Promise((resolve) => setTimeout(resolve, 100))
        }
        throw new Error(`The cards of ${messageId} never got there`)
    }

    async function signUp(who: Who) {
        const email = `${PREFIX}-${who}@example.test`
        const { accessToken } = await signInWithCode(post, email)
        await completeAccount(post, accessToken, PASSWORD)
        const me = await anyone(api().get('/api/v1/users/me')).set('Authorization', `Bearer ${accessToken}`)
        users[who] = { token: accessToken, id: me.body.data.id }
    }

    async function connectAs(who: Who): Promise<Socket> {
        const res = await as(who, api().post('/api/v1/realtime/ticket'))
        const socket = io(socketUrl, {
            auth: { ticket: res.body.data.ticket },
            transports: ['websocket'],
            reconnection: false,
            forceNew: true,
            extraHeaders: { Origin: FRONTEND }
        })
        opened.push(socket)
        await new Promise((resolve) => socket.once('ready', resolve))
        return socket
    }

    function page(request: IncomingMessage, response: ServerResponse) {
        hits.push(request.url ?? '')
        if (request.url === '/bia.png') return response.writeHead(200, { 'content-type': 'image/png' }).end(picture)
        const title = decodeURIComponent(request.url!.slice(1))
        response
            .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
            .end(
                `<head><meta property="og:title" content="${title}"><meta property="og:description" content="Tổng hợp chương 1-5"><meta property="og:image" content="/bia.png"></head>`
            )
    }

    beforeAll(async () => {
        picture = await sharp({ create: { width: 1200, height: 630, channels: 3, background: '#3355aa' } })
            .png()
            .toBuffer()
        site = createServer(page)
        await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve))
        sitePort = (site.address() as AddressInfo).port

        app = await bootApp((builder) => builder.overrideProvider(PUBLIC_NETWORK).useValue(network))
        await app.listen(0)
        socketUrl = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`
        prisma = app.get(PrismaService)
        for (const who of ['an', 'binh', 'chi'] as Who[]) await signUp(who)

        const created = await as('an', api().post('/api/v1/servers'))
            .set('Idempotency-Key', randomUUID())
            .send({ name: 'Ôn thi Giải tích 2', template: 'standard' })
        serverId = created.body.data.id
        const invite = await as('an', api().post(`/api/v1/servers/${serverId}/invites`))
            .set('Idempotency-Key', randomUUID())
            .send({ max_age_seconds: null, max_uses: null })
        for (const who of ['binh', 'chi'] as Who[]) {
            await as(who, api().post(`/api/v1/invites/${invite.body.data.code}/accept`))
        }
        const channels = await prisma.channel.findMany({ where: { serverId, type: 'text' }, select: { id: true } })
        channelId = channels[0]!.id
    })

    afterEach(() => {
        hits.length = 0
        for (const socket of opened.splice(0)) socket.disconnect()
    })

    afterAll(async () => {
        await closeApp(app)
        await new Promise((resolve) => site.close(resolve))
    })

    it('sends the message at once, and its card comes after over message.updated, its picture in our storage', async () => {
        const socket = await connectAs('chi')
        const updated = new Promise<{ message: { id: string; embeds: Record<string, unknown>[] } }>((resolve) =>
            socket.on('message.updated', resolve)
        )

        const sent = await send('binh', `Đề cương ở đây ${at('/De-cuong-on-tap')} nhé`)

        expect(sent.status).toBe(201)
        expect(sent.body.data.embeds).toEqual([])
        const { message } = await updated
        expect(message.id).toBe(sent.body.data.id)
        expect(message.embeds).toEqual([
            {
                index: 0,
                url: at('/De-cuong-on-tap'),
                kind: 'large',
                site_name: 'tailieu.test',
                title: 'De-cuong-on-tap',
                author: null,
                description: 'Tổng hợp chương 1-5',
                image: { url: expect.any(String), width: 800, height: 420 },
                video: false
            }
        ])
        const image = message.embeds[0]!.image as { url: string }
        expect(image.url).not.toContain(`${sitePort}`)
        // Kept once per picture address, made smaller (800 wide at most).
        const urlHash = createHash('sha256').update(at('/bia.png')).digest('hex')
        const row = await prisma.linkImage.findUniqueOrThrow({ where: { urlHash } })
        expect(row).toMatchObject({ key: expect.stringMatching(/^link-images\//), width: 800, height: 420 })
    })

    it('makes no card for a link inside the network, and never asks there', async () => {
        const sent = await send('binh', `Thử ${at('/Noi-bo', 'noi-bo.test')} và ${at('/Ngoai')}`)

        const embeds = await embedsOf(sent.body.data.id, (cards) => cards.length > 0)

        expect(embeds.map((card) => card.title)).toEqual(['Ngoai'])
        expect(hits).not.toContain('/Noi-bo')
    })

    it('keeps the cards of the links still there on an edit, drops the others at once, fetches the new one', async () => {
        const sent = await send('binh', `${at('/Mot')} ${at('/Hai')}`)
        await embedsOf(sent.body.data.id, (cards) => cards.length === 2)

        const edited = await edit('binh', sent.body.data.id, `${at('/Hai')} ${at('/Ba')}`)

        expect(edited.body.data.embeds.map((card: { title: string }) => card.title)).toEqual(['Hai'])
        const embeds = await embedsOf(sent.body.data.id, (cards) => cards.length === 2)
        expect(embeds.map((card) => [card.index, card.title])).toEqual([
            [0, 'Hai'],
            [1, 'Ba']
        ])
    })

    it('lets the author take a card away for everyone, for good; MANAGE_MESSAGES too; no one else', async () => {
        const sent = await send('chi', `${at('/Mot')} ${at('/Hai')}`)
        const id: string = sent.body.data.id
        await embedsOf(id, (cards) => cards.length === 2)

        expect(outcome(await removeEmbed('binh', id, 0))).toEqual([403, 'FORBIDDEN_ERROR'])
        expect((await removeEmbed('chi', id, 0)).status).toBe(200)
        expect((await removeEmbed('an', id, 1)).status).toBe(200)
        expect(outcome(await removeEmbed('chi', id, 2))).toEqual([404, 'NOT_FOUND_ERROR'])
        expect((await removeEmbed('chi', id, 0)).status).toBe(200)

        expect(await embedsOf(id, () => true)).toEqual([])
        // An edit keeping the links does not bring them back (L6, L7).
        await edit('chi', id, `Sửa: ${at('/Mot')} ${at('/Hai')}`)
        await new Promise((resolve) => setTimeout(resolve, 500))
        expect(await embedsOf(id, () => true)).toEqual([])
    })

    it('forgets only the pictures no message shows and no card took for 24 hours', async () => {
        const old = new Date(Date.now() - 48 * 3600_000)
        const shown = `link-images/itest-${randomUUID()}.webp`
        const unused = `link-images/itest-${randomUUID()}.webp`
        const recent = `link-images/itest-${randomUUID()}.webp`
        await prisma.linkImage.createMany({
            data: [
                { urlHash: randomUUID(), key: shown, width: 80, height: 80, usedAt: old },
                { urlHash: randomUUID(), key: unused, width: 80, height: 80, usedAt: old },
                { urlHash: randomUUID(), key: recent, width: 80, height: 80 }
            ]
        })
        await prisma.message.create({
            data: {
                channelId,
                authorId: users.binh.id,
                nonce: randomUUID(),
                content: 'https://a.vn',
                embeds: [
                    {
                        url: 'https://a.vn',
                        kind: 'small',
                        siteName: 'a.vn',
                        title: 'A',
                        author: null,
                        description: null,
                        image: { key: shown, width: 80, height: 80 },
                        video: false
                    }
                ]
            }
        })

        const taken = await app
            .get<LinkPreviewsPort>(LINK_PREVIEWS)
            .takeUnusedImages(new Date(Date.now() - 24 * 3600_000), 500)

        expect(taken).toContain(unused)
        expect(taken).not.toContain(shown)
        expect(taken).not.toContain(recent)
        expect(await prisma.linkImage.count({ where: { key: { in: [shown, unused, recent] } } })).toBe(2)
    })
})
