import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http'
import { AddressInfo } from 'node:net'
import { gzipSync } from 'node:zlib'
import {
    BlockedAddressError,
    fetchPublic,
    FetchFailedError,
    FetchLimits,
    INTERNET,
    isPublicAddress,
    Network
} from './public-http'

/*
 * The guard against server-side request forgery of link previews
 * (REQ-MSG-11, D-266). A local server stands in for the outside site; the
 * test's network says which names lead to it, and lets only its address
 * through, as the internet's lets only public ones.
 */

const LIMITS: FetchLimits = { maxBytes: 1024, whenLarger: 'cut', accept: 'text/html', timeoutMs: 2000 }

describe('isPublicAddress', () => {
    it.each([
        ['127.0.0.1', 'loopback'],
        ['10.1.2.3', 'private'],
        ['172.16.5.4', 'private'],
        ['192.168.1.10', 'private'],
        ['169.254.169.254', 'link-local (cloud metadata)'],
        ['100.64.0.1', 'carrier NAT'],
        ['0.0.0.0', '"this network"'],
        ['198.18.0.1', 'benchmarking'],
        ['224.0.0.1', 'multicast'],
        ['255.255.255.255', 'broadcast'],
        ['::1', 'IPv6 loopback'],
        ['::', 'unspecified'],
        ['fe80::1', 'IPv6 link-local'],
        ['fd12:3456::1', 'IPv6 private'],
        ['ff02::1', 'IPv6 multicast'],
        ['::ffff:127.0.0.1', 'IPv4 written as IPv6'],
        ['::ffff:8.8.8.8', 'IPv4 written as IPv6, even a public one'],
        ['64:ff9b::a00:1', 'NAT64'],
        ['2002:a00:1::1', '6to4'],
        ['2001:db8::1', 'documentation'],
        ['tailieu.vn', 'not an address']
    ])('refuses %s (%s)', (address) => {
        expect(isPublicAddress(address)).toBe(false)
    })

    it.each(['8.8.8.8', '1.1.1.1', '142.250.66.78', '2606:4700::1111', '2404:6800:4005:80f::200e'])(
        'lets %s through',
        (address) => {
            expect(isPublicAddress(address)).toBe(true)
        }
    )
})

describe('fetchPublic (REQ-MSG-11, D-266)', () => {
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
        handle = (_request, response) => response.end('<title>Đề cương</title>')
    })

    /** tailieu.test leads to the local server; noi-bo.test inside the network; only the server's address is let through. */
    const network = (resolve?: Network['resolve']): Network & { resolve: jest.Mock } => ({
        resolve: jest.fn(
            resolve ??
                (async (host: string) =>
                    host === 'noi-bo.test'
                        ? [{ address: '10.0.0.5', family: 4 }]
                        : [{ address: '127.0.0.1', family: 4 }])
        ),
        allowed: (address) => address === '127.0.0.1',
        anyPort: true
    })
    const at = (path: string, host = 'tailieu.test') => `http://${host}:${port}${path}`

    it('fetches a page, connecting to the address it checked', async () => {
        const response = await fetchPublic(at('/de-cuong'), LIMITS, network())

        expect(response).toMatchObject({ status: 200, url: new URL(at('/de-cuong')) })
        expect(response.body.toString()).toBe('<title>Đề cương</title>')
    })

    it('never connects inside the network: a loopback address, as the internet sees it', async () => {
        await expect(fetchPublic(`http://127.0.0.1:${port}/`, LIMITS, { ...INTERNET, anyPort: true })).rejects.toThrow(
            BlockedAddressError
        )
        expect(hits).toEqual([])
    })

    it('refuses a name that leads inside, or has any address inside among public ones', async () => {
        await expect(fetchPublic(at('/', 'noi-bo.test'), LIMITS, network())).rejects.toThrow(BlockedAddressError)
        const mixed = network(async () => [
            { address: '127.0.0.1', family: 4 },
            { address: '10.0.0.5', family: 4 }
        ])
        await expect(fetchPublic(at('/'), LIMITS, mixed)).rejects.toThrow(BlockedAddressError)
        expect(hits).toEqual([])
    })

    it('looks the name up once: a second answer, inside, is never asked for (DNS rebinding)', async () => {
        let asked = 0
        const rebinding = network(async () =>
            asked++ === 0 ? [{ address: '127.0.0.1', family: 4 }] : [{ address: '10.0.0.5', family: 4 }]
        )

        await fetchPublic(at('/'), LIMITS, rebinding)

        expect(rebinding.resolve).toHaveBeenCalledTimes(1)
        expect(hits).toEqual(['/'])
    })

    it('checks every redirect the same way', async () => {
        handle = (request, response) => {
            const to = request.url === '/noi-bo' ? at('/', 'noi-bo.test') : 'http://169.254.169.254/latest/meta-data'
            response.writeHead(302, { location: to }).end()
        }

        await expect(fetchPublic(at('/noi-bo'), LIMITS, network())).rejects.toThrow(BlockedAddressError)
        await expect(fetchPublic(at('/metadata'), LIMITS, network())).rejects.toThrow(BlockedAddressError)
    })

    it('follows 3 redirects, not a fourth', async () => {
        handle = (request, response) => {
            const step = Number(request.url!.slice(1))
            if (step < 4) response.writeHead(301, { location: `/${step + 1}` }).end()
            else response.end('<title>Tới nơi</title>')
        }

        await expect(fetchPublic(at('/1'), LIMITS, network())).resolves.toMatchObject({ url: new URL(at('/4')) })
        await expect(fetchPublic(at('/0'), LIMITS, network())).rejects.toThrow(FetchFailedError)
    })

    it.each([
        ['ftp://tailieu.test/a', 'not http or https'],
        ['javascript:alert(1)', 'not http or https'],
        ['http://an:mat-khau@tailieu.test/', 'a user and password'],
        ['http://tailieu.test:6379/', 'another port']
    ])('refuses %s (%s)', async (address) => {
        await expect(fetchPublic(address, LIMITS, { ...network(), anyPort: false })).rejects.toThrow(
            BlockedAddressError
        )
    })

    it('gives up after its time, whatever the site does', async () => {
        handle = () => undefined

        const started = Date.now()
        await expect(fetchPublic(at('/cham'), { ...LIMITS, timeoutMs: 200 }, network())).rejects.toThrow('Too slow')
        expect(Date.now() - started).toBeLessThan(1500)
    })

    it("keeps a page's start, and refuses a picture too large, unpacked or not", async () => {
        const large = Buffer.alloc(4096, 'a')
        handle = (request, response) => {
            if (request.url === '/nen') response.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync(large))
            else response.end(large)
        }

        const page = await fetchPublic(at('/trang'), LIMITS, network())
        expect(page.body.length).toBe(1024)
        await expect(fetchPublic(at('/anh'), { ...LIMITS, whenLarger: 'fail' }, network())).rejects.toThrow('Too large')
        await expect(fetchPublic(at('/nen'), { ...LIMITS, whenLarger: 'fail' }, network())).rejects.toThrow('Too large')
    })

    it('unpacks a compressed page', async () => {
        handle = (_request, response) =>
            response.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync('<title>Nén</title>'))

        const response = await fetchPublic(at('/'), LIMITS, network())

        expect(response.body.toString()).toBe('<title>Nén</title>')
    })
})
