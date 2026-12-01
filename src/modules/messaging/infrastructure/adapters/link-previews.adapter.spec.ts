import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http'
import { AddressInfo } from 'node:net'
import { RedisClientType } from 'redis'
import { PrismaService } from '@/shared/infrastructure/persistence/database/prisma.service'
import { UploadService } from '@/shared/infrastructure/storage/upload.service'
import { HttpLinkPreviews } from './link-previews.adapter'
import { Network } from './public-http'

/*
 * Link previews (REQ-MSG-11, D-116, D-266): a local server stands in for the
 * outside site, Redis, the LinkImage rows and the storage are kept in memory.
 */

const PAGE = (image = '/bia.png') =>
    `<head><meta property="og:title" content="Đề cương Giải tích 2"><meta property="og:image" content="${image}"></head>`

function world() {
    const cache = new Map<string, string>()
    const redis = {
        get: jest.fn(async (key: string) => cache.get(key) ?? null),
        set: jest.fn(async (key: string, value: string) => void cache.set(key, value))
    }
    const images = new Map<string, { key: string; width: number; height: number; usedAt: Date }>()
    const missing = () => Object.assign(new Error('No row'), { code: 'P2025' })
    const prisma = {
        linkImage: {
            update: jest.fn(async ({ where }: { where: { urlHash: string } }) => {
                const row = images.get(where.urlHash)
                if (!row) throw missing()
                row.usedAt = new Date()
                return { key: row.key, width: row.width, height: row.height }
            }),
            updateMany: jest.fn(async ({ where }: { where: { urlHash: string } }) => ({
                count: images.has(where.urlHash) ? 1 : 0
            })),
            create: jest.fn(
                async ({ data }: { data: { urlHash: string; key: string; width: number; height: number } }) =>
                    images.set(data.urlHash, { ...data, usedAt: new Date() })
            ),
            findUnique: jest.fn()
        }
    }
    let stored = 0
    const uploads = {
        uploadImage: jest.fn(async () => ({ key: `link-images/${++stored}.webp`, width: 800, height: 450 })),
        deleteFile: jest.fn()
    }
    const network: Network & { resolve: jest.Mock } = {
        resolve: jest.fn(async (host: string) =>
            host === 'noi-bo.test' ? [{ address: '10.0.0.5', family: 4 }] : [{ address: '127.0.0.1', family: 4 }]
        ),
        allowed: (address) => address === '127.0.0.1',
        anyPort: true
    }
    const previews = new HttpLinkPreviews(
        redis as unknown as RedisClientType,
        network,
        uploads as unknown as UploadService,
        prisma as unknown as PrismaService
    )
    return { previews, redis, cache, images, uploads, network }
}

describe('HttpLinkPreviews (REQ-MSG-11, D-266)', () => {
    let server: Server
    let port: number
    let handle: (request: IncomingMessage, response: ServerResponse) => void
    const hits: string[] = []

    beforeAll(async () => {
        server = createServer((request, response) => {
            hits.push(request.url ?? '')
            handle(request, response)
        })
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
        port = (server.address() as AddressInfo).port
    })
    afterAll(() => new Promise((resolve) => server.close(resolve)))
    beforeEach(() => {
        hits.length = 0
        handle = (request, response) => {
            if (request.url?.endsWith('.png')) response.writeHead(200, { 'content-type': 'image/png' }).end('png')
            else response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE())
        }
    })
    const at = (path: string, host = 'tailieu.test') => `http://${host}:${port}${path}`

    it('reads the page and keeps its picture in storage, made smaller', async () => {
        const { previews, uploads } = world()

        const page = await previews.preview(at('/de-cuong'))

        expect(page).toEqual({
            siteName: 'tailieu.test',
            title: 'Đề cương Giải tích 2',
            author: null,
            description: null,
            image: { key: 'link-images/1.webp', width: 800, height: 450 },
            video: false,
            large: false
        })
        expect(uploads.uploadImage).toHaveBeenCalledWith(
            Buffer.from('png'),
            expect.objectContaining({
                subDirectory: 'link-images',
                processing: expect.objectContaining({ maxWidth: 800 })
            })
        )
        expect(hits).toEqual(['/de-cuong', '/bia.png'])
    })

    it('answers a page again from the cache for 24 hours, its picture taken again', async () => {
        const { previews, redis } = world()
        await previews.preview(at('/de-cuong'))
        hits.length = 0

        const again = await previews.preview(at('/de-cuong'))

        expect(again?.image?.key).toBe('link-images/1.webp')
        expect(hits).toEqual([])
        expect(redis.set).toHaveBeenCalledWith(
            expect.stringMatching(/^link-preview:[0-9a-f]{64}$/),
            expect.any(String),
            {
                EX: 86400
            }
        )
    })

    it('fetches the picture again when the clean-up forgot it meanwhile', async () => {
        const { previews, images } = world()
        await previews.preview(at('/de-cuong'))
        images.clear()
        hits.length = 0

        const again = await previews.preview(at('/de-cuong'))

        expect(hits).toEqual(['/bia.png'])
        expect(again?.image?.key).toBe('link-images/2.webp')
    })

    it('keeps one picture per address: another page with it fetches nothing more', async () => {
        const { previews, uploads } = world()
        await previews.preview(at('/de-cuong'))

        await previews.preview(at('/de-thi'))

        expect(uploads.uploadImage).toHaveBeenCalledTimes(1)
        expect(hits).toEqual(['/de-cuong', '/bia.png', '/de-thi'])
    })

    it('remembers a page with no card, but not one that failed on the way', async () => {
        const { previews } = world()
        handle = (request, response) => {
            if (request.url === '/loi') response.writeHead(503).end()
            else response.writeHead(200, { 'content-type': 'application/pdf' }).end('%PDF')
        }

        expect(await previews.preview(at('/tai-lieu.pdf'))).toBeNull()
        expect(await previews.preview(at('/loi'))).toBeNull()
        hits.length = 0
        await previews.preview(at('/tai-lieu.pdf'))
        await previews.preview(at('/loi'))

        expect(hits).toEqual(['/loi'])
    })

    it('tries a page again that could not be reached: refused, or too slow', async () => {
        const { previews, network } = world()
        // Nothing listens on port 1.
        const closed = 'http://tailieu.test:1/de-cuong'

        expect(await previews.preview(closed)).toBeNull()
        expect(await previews.preview(closed)).toBeNull()

        expect(network.resolve).toHaveBeenCalledTimes(2)
    })

    it('gives no card for an address inside the network, and fetches nothing there', async () => {
        const { previews } = world()

        expect(await previews.preview(at('/', 'noi-bo.test'))).toBeNull()
        expect(hits).toEqual([])
    })

    it('keeps the card without its picture when the picture is inside the network', async () => {
        const { previews, uploads } = world()
        handle = (_request, response) =>
            response.writeHead(200, { 'content-type': 'text/html' }).end(PAGE(at('/anh.png', 'noi-bo.test')))

        const page = await previews.preview(at('/de-cuong'))

        expect(page).toMatchObject({ title: 'Đề cương Giải tích 2', image: null })
        expect(uploads.uploadImage).not.toHaveBeenCalled()
    })

    it('still previews with Redis down, keeping nothing', async () => {
        const { previews, redis } = world()
        redis.get.mockRejectedValue(new Error('Redis down'))
        redis.set.mockRejectedValue(new Error('Redis down'))

        await expect(previews.preview(at('/de-cuong'))).resolves.toMatchObject({ title: 'Đề cương Giải tích 2' })
    })
})
