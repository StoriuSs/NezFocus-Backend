import { linksIn } from './message-markdown'

/*
 * Link previews of a message (REQ-MSG-11, D-116, D-117, D-266): which links
 * get one, what an edit keeps, how a card is drawn, taking one away.
 */

/** At most this many cards on a message, in the order of their links (L2). */
export const MAX_EMBEDS = 3

/** A description is plain words, cut here (REQ-MSG-11). */
export const EMBED_DESCRIPTION_MAX = 300
/** A title is cut here: the card shows two lines of it (C-52). */
export const EMBED_TITLE_MAX = 300
/** A site's or an author's name: one line on the card. */
export const EMBED_NAME_MAX = 100

/**
 * How a card is drawn (C-52): `large` a wide picture under the words,
 * `small` a square one beside them, `text` none.
 */
export type EmbedKind = 'small' | 'large' | 'text'

/** A card's picture, in NezFocus's storage: the browser never asks the outside site (D-116). */
export interface EmbedImage {
    key: string
    width: number
    height: number
}

/** A card as the message keeps it. */
export interface Embed {
    url: string
    kind: EmbedKind
    /** `og:site_name`, else the host without `www.`. */
    siteName: string
    title: string
    /** Only on `large` (an article's author, a video's channel). */
    author: string | null
    description: string | null
    image: EmbedImage | null
    /** A video's page: its picture shows ▶ and opens the page (L5). */
    video: boolean
}

/** A card someone took away: it keeps its place, so an index names the same card, and never comes back (L6, L7). */
export interface RemovedEmbed {
    url: string
    removed: true
}

export type StoredEmbed = Embed | RemovedEmbed

export const isShown = (embed: StoredEmbed): embed is Embed => !('removed' in embed && embed.removed)

/** What a page says about itself, as a card needs it. */
export interface PagePreview {
    siteName: string
    title: string
    author: string | null
    description: string | null
    image: EmbedImage | null
    video: boolean
    /** `twitter:card` asks for a large picture. */
    large: boolean
}

/**
 * The links that get a card: the first 3 different http / https addresses of
 * the text outside code, NezFocus's own left out (the client draws those
 * itself, D-117; `siteOrigin` is its address). A link that ends up with no
 * card does not hand its place to a fourth (D-266).
 */
export function previewLinks(content: string, siteOrigin: string): string[] {
    const links: string[] = []
    for (const link of linksIn(content)) {
        if (links.includes(link) || originOf(link) === siteOrigin) continue
        links.push(link)
        if (links.length === MAX_EMBEDS) break
    }
    return links
}

/** An address's origin, or null when it is none. */
function originOf(link: string): string | null {
    try {
        return new URL(link).origin
    } catch {
        return null
    }
}

/**
 * The cards an edit keeps (L7): those of the links still there, in the new
 * order, a card taken away still away; the others go.
 */
export function keptEmbeds(embeds: readonly StoredEmbed[], links: readonly string[]): StoredEmbed[] {
    return links.flatMap((link) => embeds.find((embed) => embed.url === link) ?? [])
}

/** The links of `links` without a card yet (a card taken away counts as one). */
export const linksWithoutEmbed = (embeds: readonly StoredEmbed[], links: readonly string[]): string[] =>
    links.filter((link) => !embeds.some((embed) => embed.url === link))

/** The cards in the order of `links`: those the message has, and those just found. */
export function withFound(
    embeds: readonly StoredEmbed[],
    links: readonly string[],
    found: ReadonlyMap<string, Embed>
): StoredEmbed[] {
    return links.flatMap((link) => embeds.find((embed) => embed.url === link) ?? found.get(link) ?? [])
}

/** Wide enough to be drawn large: a landscape picture at least this wide (C-52). */
const LARGE_WIDTH = 400

/**
 * The kind of a card (C-52): a video, a page asking for a large picture, or
 * a landscape picture at least 400 wide → `large`; another picture → `small`;
 * none → `text`.
 */
export function embedKind({ image, video, large }: Pick<PagePreview, 'image' | 'video' | 'large'>): EmbedKind {
    if (!image) return 'text'
    if (video || large || (image.width >= LARGE_WIDTH && image.width > image.height)) return 'large'
    return 'small'
}

/** The card of a page at `url`. */
export function embedOf(url: string, page: PagePreview): Embed {
    const kind = embedKind(page)
    return {
        url,
        kind,
        siteName: page.siteName,
        title: page.title,
        author: kind === 'large' ? page.author : null,
        description: page.description,
        image: page.image,
        video: page.video
    }
}

/**
 * Take the card at `index` away (L6): the cards after, or `missing` when
 * there is no card there, or `removed` when it was taken away already.
 */
export function removeEmbed(embeds: readonly StoredEmbed[], index: number): StoredEmbed[] | 'missing' | 'removed' {
    const embed = embeds[index]
    if (!embed) return 'missing'
    if (!isShown(embed)) return 'removed'
    return embeds.map((one, at) => (at === index ? { url: one.url, removed: true } : one))
}

/** Words cut to `max` characters (code points), "…" last when cut. */
export function cutWords(text: string, max: number): string {
    const chars = [...text]
    return chars.length <= max
        ? text
        : `${chars
              .slice(0, max - 1)
              .join('')
              .trimEnd()}…`
}
