import { cutWords, EMBED_DESCRIPTION_MAX, EMBED_NAME_MAX, EMBED_TITLE_MAX } from '../../domain'

/*
 * What a page says about itself for a link preview (REQ-MSG-11, C-52): its
 * Open Graph and Twitter tags, else its <title> and description. Only the
 * <meta> and <title> tags of the head matter, and they are flat, so a small
 * scan reads them; scripts, styles and comments are taken out first, so a
 * tag written inside one is not read.
 */

/** A page's tags, as a card needs them; the picture still an address of the outside site. */
export interface PageTags {
    siteName: string
    title: string
    author: string | null
    description: string | null
    /** An absolute http / https address, or null. */
    imageUrl: string | null
    video: boolean
    large: boolean
}

/** The page's tags, or null when it has no title: no card (REQ-MSG-11). */
export function readPage(html: string, pageUrl: URL): PageTags | null {
    const page = withoutCode(html)
    const head = headOf(page)
    const tags = metaTags(head)
    const first = (...names: string[]) => {
        for (const name of names) {
            const value = clean(tags.get(name) ?? '')
            if (value) return value
        }
        return null
    }
    const title = first('og:title', 'twitter:title') ?? clean(titleOf(head))
    if (!title) return null
    const type = tags.get('og:type')?.toLowerCase() ?? ''
    const description = first('og:description', 'twitter:description', 'description')
    const author =
        first('article:author', 'og:article:author', 'author') ?? (type.startsWith('video') ? itemName(page) : null)
    return {
        siteName: cutWords(first('og:site_name') ?? pageUrl.hostname.replace(/^www\./, ''), EMBED_NAME_MAX),
        title: cutWords(title, EMBED_TITLE_MAX),
        author: author && cutWords(author, EMBED_NAME_MAX),
        description: description && cutWords(description, EMBED_DESCRIPTION_MAX),
        imageUrl: absolute(
            first('og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src'),
            pageUrl
        ),
        video: type.startsWith('video') || tags.has('og:video') || tags.has('og:video:url'),
        large: tags.get('twitter:card')?.toLowerCase() === 'summary_large_image'
    }
}

/*
 * Every scan here runs in linear time: the page is the outside site's, and
 * the scan runs in the API process, so a pattern that backtracks over 1 MB
 * built for it would stop every request (review of L7a). No class of
 * characters may run past a `<`, and what has no end is found by indexOf.
 */

/** Comments, scripts and styles, and how each ends. */
const CODE = [
    ['<!--', '-->'],
    ['<script', '</script'],
    ['<style', '</style']
] as const

/**
 * The page without comments, scripts and styles: no tag written in them is
 * read. One that never ends takes the rest of the page with it, as in HTML.
 */
function withoutCode(html: string): string {
    const lower = html.toLowerCase()
    // Where each kind opens next; looked for again only once passed.
    const next: number[] = CODE.map(([open]) => lower.indexOf(open))
    let kept = ''
    let at = 0
    for (;;) {
        CODE.forEach(([open], kind) => {
            if (next[kind] !== -1 && next[kind]! < at) next[kind] = lower.indexOf(open, at)
        })
        let kind = -1
        next.forEach((start, one) => {
            if (start !== -1 && (kind === -1 || start < next[kind]!)) kind = one
        })
        if (kind === -1) return kept + html.slice(at)
        const [open, close] = CODE[kind]!
        kept += html.slice(at, next[kind])
        const end = lower.indexOf(close, next[kind]! + open.length)
        if (end === -1) return kept
        if (close === '-->') at = end + close.length
        else {
            const after = lower.indexOf('>', end)
            if (after === -1) return kept
            at = after + 1
        }
    }
}

/** The words of the first <title>, up to its end (all that follows when it has none). */
function titleOf(head: string): string {
    const open = /<title\b[^<>]*>/i.exec(head)
    if (!open) return ''
    const from = open.index + open[0].length
    const end = head.toLowerCase().indexOf('</title', from)
    return head.slice(from, end === -1 ? undefined : end)
}

/** The head of the page: all of it when it has no </head>. */
function headOf(page: string): string {
    const end = page.search(/<\/head\s*>/i)
    return end === -1 ? page : page.slice(0, end)
}

/** Each <meta>'s `property` or `name` (lower case) and its `content`: the first of each name. */
function metaTags(head: string): Map<string, string> {
    const tags = new Map<string, string>()
    for (const [, inside] of head.matchAll(/<meta\b([^<>]*)>/gi)) {
        const attributes = attributesOf(inside!)
        const name = (attributes.get('property') ?? attributes.get('name') ?? attributes.get('itemprop'))?.toLowerCase()
        const content = attributes.get('content')
        if (name && content !== undefined && !tags.has(name)) tags.set(name, content)
    }
    return tags
}

/** A tag's attributes, names in lower case, values as written (quoted or not). */
function attributesOf(inside: string): Map<string, string> {
    const attributes = new Map<string, string>()
    for (const match of inside.matchAll(/([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
        attributes.set(match[1]!.toLowerCase(), match[2] ?? match[3] ?? match[4] ?? '')
    }
    return attributes
}

/** A video page's channel: the `name` of its author (`<span itemprop="author"><link itemprop="name" content="…">`), in its body. */
function itemName(page: string): string | null {
    const author = page.match(/itemprop=["']?author["']?[^<>]*>([\s\S]{0,500})/i)?.[1] ?? ''
    for (const [, inside] of author.matchAll(/<(?:link|meta)\b([^<>]*)>/gi)) {
        const attributes = attributesOf(inside!)
        if (attributes.get('itemprop') === 'name') return clean(attributes.get('content') ?? '') || null
    }
    return null
}

/** An address on the page as an absolute http / https one, or null. */
function absolute(address: string | null, pageUrl: URL): string | null {
    if (!address) return null
    try {
        const url = new URL(address, pageUrl)
        return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
    } catch {
        return null
    }
}

/**
 * Plain words: entities read, tags and runs of blank (no-break spaces too)
 * taken out, and the characters Postgres JSON refuses (NUL, a lone
 * surrogate) with the other control characters.
 */
export function clean(text: string): string {
    return printable(decodeEntities(text.replace(/<[^<>]*>/g, ' ')))
        .replace(/\s+/g, ' ')
        .trim()
}

/** Without control characters (blank ones become spaces) and lone surrogates. */
function printable(text: string): string {
    let kept = ''
    for (const char of text) {
        const code = char.codePointAt(0)!
        if (code === 9 || code === 10 || code === 13) kept += ' '
        else if (code >= 32 && code !== 127 && (code < 0xd800 || code > 0xdfff)) kept += char
    }
    return kept
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

/** `&amp;`, `&#39;`, `&#x27;` and the like as the characters they stand for; others as written. */
function decodeEntities(text: string): string {
    return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (entity, body: string) => {
        if (body[0] !== '#') return NAMED[body.toLowerCase()] ?? entity
        const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity
    })
}

/**
 * The page as text, in its character set: the `Content-Type`'s, else a
 * `<meta charset>` near the start, else UTF-8 (also for one not known).
 */
export function decodePage(body: Buffer, contentType: string | null): string {
    const declared =
        contentType?.match(/charset=["']?([\w-]+)/i)?.[1] ??
        body
            .subarray(0, 2048)
            .toString('latin1')
            .match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1]
    try {
        return new TextDecoder(declared ?? 'utf-8').decode(body)
    } catch {
        return new TextDecoder('utf-8').decode(body)
    }
}

/** A page's type: HTML only gets a card. */
export const isHtml = (contentType: string | null) =>
    /^\s*(text\/html|application\/xhtml\+xml)\b/i.test(contentType ?? '')
