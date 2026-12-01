import {
    cutWords,
    Embed,
    embedKind,
    embedOf,
    keptEmbeds,
    linksWithoutEmbed,
    PagePreview,
    previewLinks,
    removeEmbed,
    StoredEmbed,
    withFound
} from './embed.rules'
import { linksIn } from './message-markdown'

const SITE = 'https://nezfocus.vn'

const card = (url: string, title = url): Embed => ({
    url,
    kind: 'text',
    siteName: 'site',
    title,
    author: null,
    description: null,
    image: null,
    video: false
})

const page = (overrides: Partial<PagePreview> = {}): PagePreview => ({
    siteName: 'YouTube',
    title: 'Tích phân kép',
    author: 'Kênh Ôn Thi',
    description: null,
    image: null,
    video: false,
    large: false,
    ...overrides
})

describe('The links of a message (REQ-MSG-11)', () => {
    it('reads the links the client draws, never one in code', () => {
        expect(
            linksIn('Xem https://a.vn/x. và `https://b.vn` rồi\n```\nhttps://c.vn\n```\n**https://d.vn** > e')
        ).toEqual(['https://a.vn/x', 'https://d.vn'])
    })

    it('gives a card to the first 3 different links, NezFocus left out (D-117)', () => {
        const text = 'https://a.vn https://a.vn https://nezfocus.vn/invite/abc https://b.vn https://c.vn https://d.vn'
        expect(previewLinks(text, SITE)).toEqual(['https://a.vn', 'https://b.vn', 'https://c.vn'])
    })

    it('has no link to preview in words alone, or javascript:', () => {
        expect(previewLinks('javascript:alert(1) và ftp://a.vn', SITE)).toEqual([])
    })
})

describe('Editing a message keeps the cards of the links still there (L7)', () => {
    const embeds: StoredEmbed[] = [card('https://a.vn'), { url: 'https://b.vn', removed: true }, card('https://c.vn')]

    it('keeps them in the new order, one taken away still away, and drops the others', () => {
        expect(keptEmbeds(embeds, ['https://c.vn', 'https://b.vn', 'https://x.vn'])).toEqual([
            card('https://c.vn'),
            { url: 'https://b.vn', removed: true }
        ])
    })

    it('fetches only links with no card, a removed one counting as one', () => {
        expect(linksWithoutEmbed(embeds, ['https://b.vn', 'https://x.vn'])).toEqual(['https://x.vn'])
    })

    it('puts the cards found in the order of the links', () => {
        const found = new Map([['https://x.vn', card('https://x.vn')]])
        expect(withFound([card('https://a.vn')], ['https://x.vn', 'https://y.vn', 'https://a.vn'], found)).toEqual([
            card('https://x.vn'),
            card('https://a.vn')
        ])
    })
})

describe('The kind of a card (C-52)', () => {
    const wide = { key: 'k', width: 800, height: 450 }
    const square = { key: 'k', width: 300, height: 300 }

    it.each([
        ['no picture', page(), 'text'],
        ['a video', page({ image: square, video: true }), 'large'],
        ['twitter:card asking for a large picture', page({ image: square, large: true }), 'large'],
        ['a landscape picture 400 wide or more', page({ image: wide }), 'large'],
        ['a tall picture, however wide', page({ image: { key: 'k', width: 500, height: 800 } }), 'small'],
        ['a small picture', page({ image: square }), 'small']
    ])('%s → %s', (_, preview, kind) => {
        expect(embedKind(preview)).toBe(kind)
    })

    it('names an author only on a large card', () => {
        expect(embedOf('https://a.vn', page()).author).toBeNull()
        expect(embedOf('https://a.vn', page({ image: wide })).author).toBe('Kênh Ôn Thi')
    })
})

describe('Taking a card away (L6)', () => {
    it('keeps its place, without its words', () => {
        expect(removeEmbed([card('https://a.vn'), card('https://b.vn')], 1)).toEqual([
            card('https://a.vn'),
            { url: 'https://b.vn', removed: true }
        ])
    })

    it('says when there is no card there, or it is away already', () => {
        expect(removeEmbed([card('https://a.vn')], 3)).toBe('missing')
        expect(removeEmbed([{ url: 'https://a.vn', removed: true }], 0)).toBe('removed')
    })
})

describe('Cutting words', () => {
    it('cuts by characters as people count them, "…" last', () => {
        expect(cutWords('Giải tích 2', 50)).toBe('Giải tích 2')
        expect(cutWords('Giải tích 2', 6)).toBe('Giải…')
        expect(cutWords('😀😀😀', 2)).toBe('😀…')
    })
})
