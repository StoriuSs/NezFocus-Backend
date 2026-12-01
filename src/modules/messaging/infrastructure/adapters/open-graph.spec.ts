import { decodePage, isHtml, readPage } from './open-graph'

const PAGE = new URL('https://www.tailieu-giaitich.vn/de-cuong-gt2')

describe('readPage (REQ-MSG-11, C-52)', () => {
    it('reads the Open Graph tags of the head', () => {
        const html = `<!doctype html><html><head>
            <meta property="og:site_name" content="Tài liệu Giải tích">
            <meta property="og:title" content="Đề cương ôn tập Giải tích 2 &mdash; HK1">
            <meta property='og:description' content='Tổng hợp chương 1&#8211;5 &amp; đề tham khảo'>
            <meta property="og:image" content="/anh/bia.png">
            <title>Không dùng</title></head><body><meta property="og:title" content="Trong thân"></body></html>`

        expect(readPage(html, PAGE)).toEqual({
            siteName: 'Tài liệu Giải tích',
            title: 'Đề cương ôn tập Giải tích 2 &mdash; HK1',
            author: null,
            description: 'Tổng hợp chương 1–5 & đề tham khảo',
            imageUrl: 'https://www.tailieu-giaitich.vn/anh/bia.png',
            video: false,
            large: false
        })
    })

    it('falls back to <title>, the description tag, and the host without www.', () => {
        const html = `<head><title>
            Bảng công thức   tích phân</title><meta name="description" content="Mọi công thức"></head>`

        expect(readPage(html, PAGE)).toMatchObject({
            siteName: 'tailieu-giaitich.vn',
            title: 'Bảng công thức tích phân',
            description: 'Mọi công thức',
            imageUrl: null
        })
    })

    it('gives no card to a page without a title', () => {
        expect(readPage('<head><meta name="description" content="Chỉ có mô tả"></head>', PAGE)).toBeNull()
        expect(readPage('<head><title>   </title></head>', PAGE)).toBeNull()
    })

    it('reads a video page: ▶, a large picture, its channel as author', () => {
        const html = `<head>
            <meta property="og:site_name" content="YouTube">
            <meta property="og:type" content="video.other">
            <meta property="og:title" content="Tích phân kép trong tọa độ cực">
            <meta property="og:image" content="https://i.ytimg.com/vi/x/hqdefault.jpg">
            <meta name="twitter:card" content="player">
            </head><body><span itemprop="author" itemscope><link itemprop="name" content="Kênh Ôn Thi Đại Cương"></span>`

        expect(readPage(html, PAGE)).toMatchObject({ video: true, author: 'Kênh Ôn Thi Đại Cương' })
    })

    it('asks for a large picture when twitter:card says so', () => {
        const html = '<head><meta name="twitter:card" content="summary_large_image"><title>Bài viết</title></head>'

        expect(readPage(html, PAGE)?.large).toBe(true)
    })

    it('reads no tag written in a script, a style or a comment', () => {
        const html = `<head>
            <script>document.write('<meta property="og:title" content="Giả">')</script>
            <!-- <meta property="og:image" content="http://10.0.0.5/a.png"> -->
            <style>meta{}</style>
            <title>Thật</title></head>`

        expect(readPage(html, PAGE)).toMatchObject({ title: 'Thật', imageUrl: null })
    })

    it('keeps the words plain and short: tags out, description cut at 300', () => {
        const html = `<head><title><b>Đậm</b> và thường</title>
            <meta property="og:description" content="${'Một đoạn mô tả rất dài. '.repeat(20)}"></head>`

        const page = readPage(html, PAGE)!
        expect(page.title).toBe('Đậm và thường')
        expect([...page.description!]).toHaveLength(300)
        expect(page.description!.endsWith('…')).toBe(true)
    })

    it('takes only http / https pictures', () => {
        const html = '<head><title>A</title><meta property="og:image" content="javascript:alert(1)"></head>'

        expect(readPage(html, PAGE)?.imageUrl).toBeNull()
    })
})

describe('decodePage', () => {
    it("reads the page in its character set: the header's, else its <meta charset>, else UTF-8", () => {
        const latin = Buffer.from('<title>Caf\xe9</title>', 'latin1')

        expect(decodePage(latin, 'text/html; charset=ISO-8859-1')).toBe('<title>Café</title>')
        expect(decodePage(Buffer.concat([Buffer.from('<meta charset="iso-8859-1">'), latin]), 'text/html')).toContain(
            'Café'
        )
        expect(decodePage(Buffer.from('<title>Giải tích</title>'), null)).toBe('<title>Giải tích</title>')
        expect(decodePage(Buffer.from('<title>Giải tích</title>'), 'text/html; charset=khong-co')).toBe(
            '<title>Giải tích</title>'
        )
    })

    it('takes HTML only', () => {
        expect(isHtml('text/html; charset=utf-8')).toBe(true)
        expect(isHtml('application/xhtml+xml')).toBe(true)
        expect(isHtml('application/pdf')).toBe(false)
        expect(isHtml(null)).toBe(false)
    })
})

describe('readPage on a hostile page (review C1, R1)', () => {
    // The scan runs in the API process: a page built to make a pattern
    // backtrack would stop every request while it runs.
    it.each(['<!--', '<script', '<style', '<meta ', '<title>', '<title', '<b', '&#', 'itemprop="author">'])(
        'reads 1 MB of %j in linear time',
        (piece) => {
            const html = `<meta property="og:type" content="video">${piece.repeat(Math.floor(1_000_000 / piece.length))}`

            const started = performance.now()
            readPage(html, PAGE)

            expect(performance.now() - started).toBeLessThan(500)
        }
    )

    it('reads a title of 1 MB of "<" in linear time', () => {
        const html = `<head><meta property="og:title" content="${'<a'.repeat(500_000)}"></head>`

        const started = performance.now()
        readPage(html, PAGE)

        expect(performance.now() - started).toBeLessThan(500)
    })

    it('keeps no control character or lone surrogate, which Postgres JSON refuses', () => {
        const page = readPage('<head><title>a\u0000b&#xD800; c\u0007</title></head>', PAGE)

        expect(page?.title).toBe('ab c')
    })
})
