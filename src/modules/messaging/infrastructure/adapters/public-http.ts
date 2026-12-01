import { LookupAddress } from 'node:dns'
import { Resolver } from 'node:dns/promises'
import http, { IncomingMessage } from 'node:http'
import https from 'node:https'
import { BlockList, isIP, LookupFunction } from 'node:net'
import { pipeline, Readable } from 'node:stream'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'

/*
 * Fetching a page or a picture somebody linked to, without letting the link
 * reach inside our network (REQ-MSG-11, D-116, D-266): server-side request
 * forgery. Whoever writes a message chooses the address, so:
 * - only http / https, on their usual ports, with no user and password;
 * - the host is looked up once, every address it has must be on the public
 *   internet, and the connection goes to exactly the address checked (a
 *   second lookup could answer differently: DNS rebinding);
 * - each redirect is checked the same way, 3 at most;
 * - 3 seconds for the whole of it, and a cap on what is read.
 */

/** IPv4 ranges never fetched from: private, loopback, link-local, shared, documentation, multicast, reserved. */
const BLOCKED_IPV4 = new BlockList()
for (const [network, prefix] of [
    ['0.0.0.0', 8], // "this network"
    ['10.0.0.0', 8], // private
    ['100.64.0.0', 10], // shared address space (carrier NAT)
    ['127.0.0.0', 8], // loopback
    ['169.254.0.0', 16], // link-local, where cloud metadata services answer
    ['172.16.0.0', 12], // private
    ['192.0.0.0', 24], // protocol assignments
    ['192.0.2.0', 24], // documentation
    ['192.88.99.0', 24], // 6to4 relay
    ['192.168.0.0', 16], // private
    ['198.18.0.0', 15], // benchmarking
    ['198.51.100.0', 24], // documentation
    ['203.0.113.0', 24], // documentation
    ['224.0.0.0', 4], // multicast
    ['240.0.0.0', 4] // reserved, and the broadcast address
] as const) {
    BLOCKED_IPV4.addSubnet(network, prefix, 'ipv4')
}
/**
 * IPv6 ranges never fetched from, inside the global ones. A list of their own:
 * BlockList checks an IPv4 address against IPv6 rules too (as ::ffff:a.b.c.d),
 * so ::ffff:0:0/96 among the IPv4 ones would refuse every IPv4 address.
 */
const BLOCKED_IPV6 = new BlockList()
for (const [network, prefix] of [
    ['::ffff:0:0', 96], // an IPv4 address written as IPv6: never needed from DNS, so none at all
    ['64:ff9b::', 96], // NAT64, an IPv4 address inside
    ['64:ff9b:1::', 48], // local NAT64
    ['2001::', 23], // protocol assignments (Teredo among them)
    ['2001:db8::', 32], // documentation
    ['2002::', 16] // 6to4, an IPv4 address inside
] as const) {
    BLOCKED_IPV6.addSubnet(network, prefix, 'ipv6')
}
/** The only IPv6 addresses on the public internet: global unicast (loopback, link-local, private, multicast are outside). */
const GLOBAL_IPV6 = new BlockList()
GLOBAL_IPV6.addSubnet('2000::', 3, 'ipv6')

/** An IP address on the public internet: anything else may be inside our network. */
export function isPublicAddress(address: string): boolean {
    const family = isIP(address)
    if (family === 4) return !BLOCKED_IPV4.check(address, 'ipv4')
    if (family === 6) return GLOBAL_IPV6.check(address, 'ipv6') && !BLOCKED_IPV6.check(address, 'ipv6')
    return false
}

/** Where addresses come from, and which may be fetched from: the internet's, but in tests. */
export interface Network {
    resolve(host: string): Promise<LookupAddress[]>
    allowed(address: string): boolean
    /** Any port, not only 80 / 443: a test's server listens on one it is given. */
    anyPort?: boolean
}

/**
 * DNS asked directly (c-ares), 1 second, once: not the system's lookup,
 * which holds one of the few threads file reads, zip and password hashing
 * share for as long as a silent name server takes (review of L7a).
 */
const resolver = new Resolver({ timeout: 1000, tries: 1 })

/** Every address of the name, IPv4 and IPv6; none when it has neither. */
async function resolveBoth(host: string): Promise<LookupAddress[]> {
    const [v4, v6] = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)])
    return [
        ...(v4.status === 'fulfilled' ? v4.value.map((address) => ({ address, family: 4 })) : []),
        ...(v6.status === 'fulfilled' ? v6.value.map((address) => ({ address, family: 6 })) : [])
    ]
}

export const INTERNET: Network = { resolve: resolveBoth, allowed: isPublicAddress }

/** The address leads somewhere it may not, or is not http / https at all. */
export class BlockedAddressError extends Error {}

/** The fetch did not finish: refused, broken, too slow, too many redirects, too large. */
export class FetchFailedError extends Error {}

export interface FetchLimits {
    /** The most bytes read, once unpacked (a small compressed body may unpack huge). */
    maxBytes: number
    /** A larger body: keep its start (`cut`, a page's head is enough), or fail (`fail`, a picture). */
    whenLarger: 'cut' | 'fail'
    /** The `Accept` header. */
    accept: string
    /** For everything, redirects included. */
    timeoutMs: number
}

export interface PublicResponse {
    /** Where it was answered from, after redirects. */
    url: URL
    status: number
    contentType: string | null
    body: Buffer
}

const MAX_REDIRECTS = 3
const USER_AGENT = 'Mozilla/5.0 (compatible; NezFocusBot/1.0; link preview)'
const PORTS: Record<string, string[]> = { 'http:': ['', '80'], 'https:': ['', '443'] }

/** Fetch `address` from the public internet only, following up to 3 redirects. */
export async function fetchPublic(
    address: string,
    limits: FetchLimits,
    net: Network = INTERNET
): Promise<PublicResponse> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), limits.timeoutMs)
    try {
        let url = allowedUrl(address, net)
        for (let redirects = 0; ; redirects++) {
            const ips = await beforeAbort(addressesOf(url, net), controller.signal)
            const response = await get(url, ips, limits.accept, controller.signal)
            const location = response.headers.location
            if (response.statusCode && response.statusCode >= 300 && response.statusCode < 400 && location) {
                response.destroy()
                if (redirects === MAX_REDIRECTS) throw new FetchFailedError('Too many redirects')
                url = allowedUrl(new URL(location, url).href, net)
                continue
            }
            return {
                url,
                status: response.statusCode ?? 0,
                contentType: response.headers['content-type'] ?? null,
                body: await readBody(response, limits)
            }
        }
    } catch (error) {
        if (error instanceof BlockedAddressError || error instanceof FetchFailedError) throw error
        throw new FetchFailedError(controller.signal.aborted ? 'Too slow' : (error as Error).message)
    } finally {
        clearTimeout(timer)
    }
}

/** The address as a URL that may be fetched: http / https, their usual ports, no user and password. */
function allowedUrl(address: string, net: Network): URL {
    let url: URL
    try {
        url = new URL(address)
    } catch {
        throw new BlockedAddressError(`Not an address: ${address}`)
    }
    const ports = PORTS[url.protocol]
    if (!ports) throw new BlockedAddressError(`Not http or https: ${url.protocol}`)
    if (!net.anyPort && !ports.includes(url.port)) throw new BlockedAddressError(`Not its usual port: ${url.port}`)
    if (url.username || url.password) throw new BlockedAddressError('An address with a user and password')
    return url
}

/** The addresses to connect to: every address the host has must be allowed, as DNS may hand out any of them. */
async function addressesOf(url: URL, net: Network): Promise<LookupAddress[]> {
    // An IPv6 host is written in brackets.
    const host = url.hostname.replace(/^\[(.*)\]$/, '$1')
    const family = isIP(host)
    const addresses = family ? [{ address: host, family }] : await net.resolve(host)
    if (!addresses.length) throw new FetchFailedError(`No address for ${host}`)
    const inside = addresses.find(({ address }) => !net.allowed(address))
    if (inside) throw new BlockedAddressError(`${host} leads to ${inside.address}`)
    return addresses
}

/** `promise`, unless the time runs out first (a DNS lookup cannot be cancelled). */
function beforeAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
    return new Promise((resolve, reject) => {
        const abort = () => reject(new FetchFailedError('Too slow'))
        if (signal.aborted) return abort()
        signal.addEventListener('abort', abort, { once: true })
        promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
    })
}

/**
 * A GET connected to exactly the addresses checked: its own lookup answers
 * them, whatever the host's DNS says now. HTTPS still checks the
 * certificate against the host's name. No shared agent: no connection made
 * for another address is used again.
 */
function get(url: URL, ips: LookupAddress[], accept: string, signal: AbortSignal): Promise<IncomingMessage> {
    // All of them when asked for all: Node tries the next when one family cannot be reached.
    const pinned: LookupFunction = (_host, options, callback) => {
        if (options.all) callback(null, ips)
        else callback(null, ips[0]!.address, ips[0]!.family)
    }
    const client = url.protocol === 'https:' ? https : http
    return new Promise((resolve, reject) => {
        client
            .get(
                url,
                {
                    agent: false,
                    lookup: pinned,
                    signal,
                    headers: {
                        'user-agent': USER_AGENT,
                        accept,
                        'accept-language': 'vi,en;q=0.8',
                        'accept-encoding': 'gzip, deflate, br'
                    }
                },
                resolve
            )
            .on('error', reject)
    })
}

/** The body, unpacked, up to `maxBytes`: its start when it may be cut, else a failure past it. */
async function readBody(response: IncomingMessage, { maxBytes, whenLarger }: FetchLimits): Promise<Buffer> {
    const declared = Number(response.headers['content-length'])
    if (whenLarger === 'fail' && declared > maxBytes) {
        response.destroy()
        throw new FetchFailedError('Too large')
    }
    const chunks: Buffer[] = []
    let size = 0
    let stream: Readable | undefined
    try {
        stream = unpacked(response)
        for await (const chunk of stream) {
            const bytes = chunk as Buffer
            if (size + bytes.length > maxBytes) {
                if (whenLarger === 'fail') throw new FetchFailedError('Too large')
                chunks.push(bytes.subarray(0, maxBytes - size))
                size = maxBytes
                break
            }
            chunks.push(bytes)
            size += bytes.length
        }
    } finally {
        // Nothing more is read: the connection goes.
        response.destroy()
        stream?.destroy()
    }
    return Buffer.concat(chunks, size)
}

/** The body as sent, unpacked when compressed. */
function unpacked(response: IncomingMessage): Readable {
    const encoding = (response.headers['content-encoding'] ?? 'identity').trim().toLowerCase()
    const unpack =
        encoding === 'gzip' || encoding === 'x-gzip'
            ? createGunzip()
            : encoding === 'deflate'
              ? createInflate()
              : encoding === 'br'
                ? createBrotliDecompress()
                : null
    if (unpack) return pipeline(response, unpack, () => undefined)
    if (encoding !== 'identity') throw new FetchFailedError(`Unknown encoding: ${encoding}`)
    return response
}
