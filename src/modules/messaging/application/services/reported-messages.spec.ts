import { MessageRepositoryPort } from '../../domain'
import { AttachmentStoragePort } from '../ports'
import { ReportedMessages } from './reported-messages'

const stored = {
    id: 'm1',
    channelId: 'hoi-dap',
    type: 'regular' as const,
    author: { id: 'khanh', username: 'khanh', displayName: 'Khánh', avatarKey: 'avatars/k.png' },
    content: 'Bán đề <@chi>',
    systemEvent: null,
    systemData: null,
    replyTo: null,
    pinned: false,
    systemUser: null,
    systemUsers: [],
    mentionEveryone: false,
    mentionHereUserIds: [],
    mentionRoleIds: [],
    mentionUsers: [{ id: 'chi', username: 'chi', displayName: 'Chi', avatarKey: null }],
    attachments: [
        {
            id: 'f1',
            filename: 'de.pdf',
            size: 10,
            contentType: 'application/pdf',
            storageKey: 'attachments/f1',
            thumbnailKey: null,
            width: null,
            height: null
        }
    ],
    editedAt: null,
    createdAt: new Date('2026-10-18T13:05:00Z'),
    deleted: false
}

function setUp() {
    const messages = {
        find: jest.fn(async (id: string) =>
            id === 'm1' ? stored : id === 'm-gone' ? { ...stored, deleted: true } : null
        ),
        findLive: jest.fn(async (ids: string[]) =>
            ids.includes('m1') ? [{ ...stored, editedAt: new Date('2026-10-18T14:00:00Z') }] : []
        )
    } as unknown as MessageRepositoryPort
    const storage = {
        readLink: jest.fn(
            async (key: string, options: { contentDisposition: string }) =>
                `https://s/${key}#${options.contentDisposition}`
        )
    } as unknown as AttachmentStoragePort
    return new ReportedMessages(messages, storage)
}

describe('ReportedMessages (REPORTED_MESSAGES, D-264)', () => {
    it('gives the message as a report copies it: text, author, the people it names, its files', async () => {
        expect(await setUp().messageOf('m1')).toEqual({
            id: 'm1',
            channelId: 'hoi-dap',
            type: 'regular',
            author: { id: 'khanh', username: 'khanh', displayName: 'Khánh', avatarKey: 'avatars/k.png' },
            content: 'Bán đề <@chi>',
            mentionUsers: [{ id: 'chi', username: 'chi', displayName: 'Chi', avatarKey: null }],
            files: [stored.attachments[0]],
            editedAt: null,
            createdAt: stored.createdAt
        })
    })

    it('gives none of a deleted message, nor of one that is not', async () => {
        expect(await setUp().messageOf('m-gone')).toBeNull()
        expect(await setUp().messageOf('nope')).toBeNull()
    })

    it('says what became of each: edited, or deleted when it is not live', async () => {
        expect(await setUp().statesOf(['m1', 'm-gone'])).toEqual([
            { id: 'm1', editedAt: new Date('2026-10-18T14:00:00Z'), deleted: false },
            { id: 'm-gone', editedAt: null, deleted: true }
        ])
        expect(await setUp().statesOf([])).toEqual([])
    })

    it("signs the copies' links as the chat signs its own: a PDF shown in the browser, and a download", async () => {
        const [view] = await setUp().fileViews([{ ...stored.attachments[0]!, storageKey: 'reports/t1/f1' }])
        expect(view!.url).toContain('reports/t1/f1#inline')
        expect(view!.downloadUrl).toContain('reports/t1/f1#attachment')
    })
})
