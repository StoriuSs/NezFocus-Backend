import { createHash } from 'node:crypto'
import { Inject, Injectable, Logger } from '@nestjs/common'
import { RedisClientType } from 'redis'
import { ERROR_TYPES } from '@/shared/constants'
import { REDIS_CLIENT } from '@/shared/infrastructure/cache/redis-client.provider'
import { PrismaService } from '@/shared/infrastructure/persistence/database/prisma.service'
import { UploadService } from '@/shared/infrastructure/storage/upload.service'
import { CustomException } from '@/shared/presentation/exceptions'
import { LinkPreviewsPort } from '../../application/ports'
import { EmbedImage, PagePreview } from '../../domain'
import { decodePage, isHtml, PageTags, readPage } from './open-graph'
import { BlockedAddressError, fetchPublic, FetchFailedError, Network } from './public-http'

/** Where the network to fetch from is given (the internet's; a test may give its own). */
export const PUBLIC_NETWORK = Symbol('PublicNetwork')

/** A page's preview is kept this long, by its address (REQ-MSG-11). */
const CACHE_SECONDS = 24 * 3600
/** At most this much of a page is read: its head is near the start (REQ-MSG-11). */
const PAGE_MAX_BYTES = 1024 * 1024
/** A picture larger than this gets no place on a card (REQ-MSG-11). */
const IMAGE_MAX_BYTES = 5 * 1024 * 1024
const TIMEOUT_MS = 3000
/** Pictures are kept no larger than this, WebP, without their metadata; a GIF's first frame (sharp reads one). */
const IMAGE = {
    convertToWebp: true,
    quality: 80,
    stripMetadata: true,
    maxWidth: 800,
    maxHeight: 800,
    inputFormats: ['jpeg', 'png', 'webp', 'gif']
} as const

/** What the cache keeps of a page: its preview with the picture's address, or `null` when it has none. */
interface Cached {
    page: (Omit<PagePreview, 'image'> & { imageUrl: string | null; image: EmbedImage | null }) | null
}

const hashOf = (text: string) => createHash('sha256').update(text).digest('hex')
const prismaCode = (error: unknown) => (error as { code?: string })?.code

/** A kept page as a preview, with `image` as its picture. */
const previewOf = (page: NonNullable<Cached['page']>, image: EmbedImage | null): PagePreview => ({
    siteName: page.siteName,
    title: page.title,
    author: page.author,
    description: page.description,
    image,
    video: page.video,
    large: page.large
})

/**
 * Link previews (REQ-MSG-11, D-116, D-266): the page through `fetchPublic`
 * (no address inside the network), its tags read by `readPage`, its picture
 * fetched the same way, made smaller and kept once per address in storage
 * (`LinkImage`), the result kept in Redis for 24 hours. A page that surely
 * has no card (not HTML, no title, an error status below 500, an address
 * inside) is remembered too; one that failed on the way (too slow, refused)
 * is not, and may be tried again. Redis down: fetched anyway, not kept.
 */
@Injectable()
export class HttpLinkPreviews implements LinkPreviewsPort {
    private readonly logger = new Logger(HttpLinkPreviews.name)

    constructor(
        @Inject(REDIS_CLIENT) private readonly redis: RedisClientType,
        @Inject(PUBLIC_NETWORK) private readonly network: Network,
        private readonly uploads: UploadService,
        private readonly prisma: PrismaService
    ) {}

    async preview(url: string): Promise<PagePreview | null> {
        const key = `link-preview:${hashOf(url)}`
        const cached = await this.cached(key)
        if (cached) return cached.page && (await this.withImage(cached.page))
        const fetched = await this.fetchPage(url)
        if (fetched.keep) await this.keep(key, { page: fetched.page })
        return fetched.page && previewOf(fetched.page, fetched.page.image)
    }

    async takeUnusedImages(usedBefore: Date, limit: number): Promise<string[]> {
        // Locked and checked again as they are deleted: a card taking one meanwhile keeps it.
        const rows = await this.prisma.$queryRaw<{ key: string }[]>`
            DELETE FROM "LinkImage" WHERE "urlHash" IN (
                SELECT image."urlHash" FROM "LinkImage" image
                WHERE image."usedAt" < ${usedBefore}
                    AND NOT EXISTS (
                        SELECT 1 FROM "Message" message
                        WHERE message."embeds" <> '[]'
                            AND message."embeds" @> jsonb_build_array(
                                jsonb_build_object('image', jsonb_build_object('key', image."key")))
                    )
                ORDER BY image."usedAt"
                LIMIT ${limit}
                FOR UPDATE SKIP LOCKED
            )
            RETURNING "key"`
        return rows.map((row) => row.key)
    }

    /** The page's preview, and whether it may be kept: not after a failure on the way. */
    private async fetchPage(url: string): Promise<{ page: Cached['page']; keep: boolean }> {
        let tags: PageTags | null
        try {
            const response = await fetchPublic(
                url,
                {
                    maxBytes: PAGE_MAX_BYTES,
                    whenLarger: 'cut',
                    accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
                    timeoutMs: TIMEOUT_MS
                },
                this.network
            )
            // Busy, too many asks, or down: it may answer later.
            if (response.status >= 500 || response.status === 408 || response.status === 429)
                return { page: null, keep: false }
            if (response.status >= 300 || !isHtml(response.contentType)) return { page: null, keep: true }
            tags = readPage(decodePage(response.body, response.contentType), response.url)
        } catch (error) {
            if (error instanceof BlockedAddressError) return { page: null, keep: true }
            if (error instanceof FetchFailedError) return { page: null, keep: false }
            throw error
        }
        if (!tags) return { page: null, keep: true }
        const { imageUrl, ...words } = tags
        return { page: { ...words, imageUrl, image: imageUrl ? await this.imageOf(imageUrl) : null }, keep: true }
    }

    /** A page from the cache with its picture still kept: taken again (it stays), or fetched again once forgotten. */
    private async withImage(page: NonNullable<Cached['page']>): Promise<PagePreview> {
        if (!page.imageUrl || !page.image) return previewOf(page, page.image)
        const { count } = await this.prisma.linkImage.updateMany({
            // The same file: one forgotten and stored again since has another key.
            where: { urlHash: hashOf(page.imageUrl), key: page.image.key },
            data: { usedAt: new Date() }
        })
        return previewOf(page, count ? page.image : await this.imageOf(page.imageUrl))
    }

    /**
     * The picture at `imageUrl`, kept once per address: the one kept already
     * (taken again), else fetched, made smaller and stored. Null when it
     * cannot be had: inside the network, too slow, not an image, too large.
     */
    private async imageOf(imageUrl: string): Promise<EmbedImage | null> {
        const urlHash = hashOf(imageUrl)
        try {
            const kept = await this.prisma.linkImage.update({
                where: { urlHash },
                data: { usedAt: new Date() },
                select: { key: true, width: true, height: true }
            })
            return kept
        } catch (error) {
            if (prismaCode(error) !== 'P2025') throw error
        }
        let body: Buffer
        try {
            const response = await fetchPublic(
                imageUrl,
                { maxBytes: IMAGE_MAX_BYTES, whenLarger: 'fail', accept: 'image/*', timeoutMs: TIMEOUT_MS },
                this.network
            )
            if (response.status !== 200) return null
            body = response.body
        } catch (error) {
            if (error instanceof BlockedAddressError || error instanceof FetchFailedError) return null
            throw error
        }
        let stored: EmbedImage
        try {
            const image = await this.uploads.uploadImage(body, {
                processing: IMAGE,
                subDirectory: 'link-images',
                filenamePrefix: urlHash.slice(0, 16),
                baseName: 'image'
            })
            stored = { key: image.key, width: image.width ?? 0, height: image.height ?? 0 }
        } catch (error) {
            // Not a JPEG, PNG, WebP or GIF, or one sharp refuses: no picture.
            if (
                error instanceof CustomException &&
                (error.type === ERROR_TYPES.UPLOAD_INVALID_TYPE || error.type === ERROR_TYPES.IMAGE_PROCESSING_FAILED)
            )
                return null
            // Sharp busy with people's uploads, the storage down: the card goes without its picture.
            this.logger.warn(`Link preview picture not stored: ${(error as Error).message}`)
            return null
        }
        try {
            await this.prisma.linkImage.create({ data: { urlHash, ...stored } })
            return stored
        } catch (error) {
            if (prismaCode(error) !== 'P2002') throw error
            // Another job stored the same picture meanwhile: theirs is kept, ours goes.
            await this.uploads.deleteFile(stored.key).catch(() => undefined)
            return this.prisma.linkImage.findUnique({
                where: { urlHash },
                select: { key: true, width: true, height: true }
            })
        }
    }

    /** What the cache has for the page; undefined when nothing, or Redis cannot say. */
    private async cached(key: string): Promise<Cached | undefined> {
        try {
            const text = await this.redis.get(key)
            return text ? (JSON.parse(text) as Cached) : undefined
        } catch (error) {
            this.logger.warn(`Link preview cache not read: ${(error as Error).message}`)
            return undefined
        }
    }

    private async keep(key: string, value: Cached): Promise<void> {
        try {
            await this.redis.set(key, JSON.stringify(value), { EX: CACHE_SECONDS })
        } catch (error) {
            this.logger.warn(`Link preview cache not written: ${(error as Error).message}`)
        }
    }
}
