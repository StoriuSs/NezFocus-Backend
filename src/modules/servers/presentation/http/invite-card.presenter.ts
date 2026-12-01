import { InvitePreview } from '../../application'

/*
 * The link preview of an invite shared outside NezFocus (REQ-SRV-07, D-86,
 * D-266): Zalo, Messenger, Facebook read Open Graph tags, and the web app
 * is a single page that has none of its own, so the proxy hands their
 * readers this page instead (ARCHITECTURE). A link that no longer opens gets
 * NezFocus's own card, as the web app's index.html has it: no server named.
 */

/** Where the card lives and what it is called. */
export interface CardSite {
    /** `APP_NAME`. */
    name: string
    /** `FRONTEND_URL`: the invite link and the general picture are there. */
    url: string
}

const WORDS = {
    vi: {
        invite: (server: string, site: string) => `Lời mời tham gia ${server} trên ${site}`,
        members: (count: number) => `${count} thành viên`,
        title: (site: string) => `${site} — Học nhóm theo một nhịp chung`,
        about: 'Phòng học nhóm cho sinh viên: học cùng bạn bè, theo một nhịp chung.'
    },
    en: {
        invite: (server: string, site: string) => `An invite to join ${server} on ${site}`,
        members: (count: number) => `${count} ${count === 1 ? 'member' : 'members'}`,
        title: (site: string) => `${site} — Study together, in one rhythm`,
        about: 'Group study rooms for students: study with friends, in one shared rhythm.'
    }
} as const

export type CardLanguage = keyof typeof WORDS

/** English when the reader asks for it before Vietnamese; Vietnamese otherwise. */
export function cardLanguage(acceptLanguage: string | undefined): CardLanguage {
    const first = (acceptLanguage ?? '').split(',')[0]?.trim().toLowerCase() ?? ''
    return first.startsWith('en') ? 'en' : 'vi'
}

/**
 * The page: the server's name, how many are in it and its icon for a live
 * invite; NezFocus's own card for none (`preview` null).
 */
export function inviteCardHtml(
    site: CardSite,
    path: string,
    preview: InvitePreview | null,
    language: CardLanguage
): string {
    const words = WORDS[language]
    const url = `${site.url}${path}`
    const card = preview
        ? {
              title: preview.server.name,
              description: `${words.invite(preview.server.name, site.name)} · ${words.members(preview.server.memberCount)}`,
              image: preview.server.iconUrl,
              large: false
          }
        : { title: words.title(site.name), description: words.about, image: `${site.url}/og-image.png`, large: true }
    const tags: [string, string, string][] = [
        ['property', 'og:type', 'website'],
        ['property', 'og:site_name', site.name],
        ['property', 'og:title', card.title],
        ['property', 'og:description', card.description],
        ['property', 'og:url', url],
        ['property', 'og:locale', language === 'vi' ? 'vi_VN' : 'en_US'],
        ...(card.image ? ([['property', 'og:image', card.image]] as [string, string, string][]) : []),
        ['name', 'twitter:card', card.large ? 'summary_large_image' : 'summary'],
        ['name', 'description', card.description]
    ]
    return [
        '<!doctype html>',
        `<html lang="${language}">`,
        '<head>',
        '<meta charset="utf-8">',
        `<title>${escapeHtml(card.title)}</title>`,
        ...tags.map(([kind, name, content]) => `<meta ${kind}="${name}" content="${escapeHtml(content)}">`),
        `<link rel="canonical" href="${escapeHtml(url)}">`,
        '</head>',
        `<body><a href="${escapeHtml(url)}">${escapeHtml(card.title)}</a></body>`,
        '</html>'
    ].join('\n')
}

/** Text safe inside an element or a quoted attribute: a server's name is whatever its owner typed. */
export function escapeHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
}
