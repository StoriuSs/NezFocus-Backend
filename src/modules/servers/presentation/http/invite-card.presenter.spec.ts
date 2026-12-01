import { InvitePreview } from '../../application'
import { cardLanguage, escapeHtml, inviteCardHtml } from './invite-card.presenter'

const SITE = { name: 'NezFocus', url: 'https://nezfocus.vn' }

const preview = (name = 'Ôn thi Giải tích 2', iconUrl: string | null = 'https://files.nezfocus.vn/icons/ot.webp') =>
    ({
        code: 'abcd1234',
        server: { id: 's1', name, iconUrl, memberCount: 24, onlineCount: 3 },
        inviterName: 'An',
        channel: null
    }) as InvitePreview

/** The content of each tag the page has, by its name. */
const tagsOf = (html: string) =>
    Object.fromEntries(
        [...html.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]*)">/g)].map(([, name, content]) => [
            name,
            content
        ])
    )

describe('The link preview of an invite (REQ-SRV-07, D-86)', () => {
    it("names the server, how many are in it, and shows its icon, linking to the invite's page", () => {
        const tags = tagsOf(inviteCardHtml(SITE, '/invite/abcd1234', preview(), 'vi'))

        expect(tags).toMatchObject({
            'og:title': 'Ôn thi Giải tích 2',
            'og:description': 'Lời mời tham gia Ôn thi Giải tích 2 trên NezFocus · 24 thành viên',
            'og:image': 'https://files.nezfocus.vn/icons/ot.webp',
            'og:url': 'https://nezfocus.vn/invite/abcd1234',
            'og:site_name': 'NezFocus',
            'twitter:card': 'summary'
        })
    })

    it("gives NezFocus's own card for a link that no longer opens: no server named", () => {
        const html = inviteCardHtml(SITE, '/invite/abcd1234', null, 'vi')

        expect(tagsOf(html)).toMatchObject({
            'og:title': 'NezFocus — Học nhóm theo một nhịp chung',
            'og:image': 'https://nezfocus.vn/og-image.png',
            'twitter:card': 'summary_large_image'
        })
        expect(html).not.toContain('Giải tích')
    })

    it('leaves the picture out for a server without an icon', () => {
        expect(
            tagsOf(inviteCardHtml(SITE, '/invite/abcd1234', preview('Nhóm', null), 'vi'))['og:image']
        ).toBeUndefined()
    })

    it('speaks English to a reader asking for it first', () => {
        expect(cardLanguage('en-US,en;q=0.9,vi;q=0.8')).toBe('en')
        expect(cardLanguage('vi-VN,vi;q=0.9,en;q=0.8')).toBe('vi')
        expect(cardLanguage(undefined)).toBe('vi')
        expect(tagsOf(inviteCardHtml(SITE, '/invite/abcd1234', preview(), 'en'))['og:description']).toBe(
            'An invite to join Ôn thi Giải tích 2 on NezFocus · 24 members'
        )
    })

    it("keeps a server's name as words, whatever its owner typed", () => {
        const html = inviteCardHtml(SITE, '/invite/abcd1234', preview('"><script>alert(1)</script>'), 'vi')

        expect(html).not.toContain('<script')
        expect(tagsOf(html)['og:title']).toBe(escapeHtml('"><script>alert(1)</script>'))
    })
})
