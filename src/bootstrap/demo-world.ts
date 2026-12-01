// Builds the demo world of the screen specs (docs/design/screens/README.md ›
// Bộ dữ liệu mẫu) in a local database, for the landing page's screenshots
// (D-262) and for demos: An and twelve friends, three servers, the chat of
// that evening, the tasks, and a study session running in "Phòng học im lặng".
// Straight into the database, like load-accounts.ts: the story's past cannot
// go through the API. For throwaway environments only; it refuses to run in
// production.
//
//   DEMO_PASSWORD='...' pnpm demo:world
//
// Every time is counted back from a moment a little after the run (D-262,
// added 30/11/2026): then the room's clock shows 18:42 of round 2, An has
// studied 45 minutes today on a streak of 6 days. The clock times and dates
// are those of the run, not 21:47 on 18/10/2026. DEMO_LEAD_SECONDS (150 by
// default, 30 to 300: round 2 began 6:18 before that moment, and must have
// begun by the run) is how far ahead it is: the time to start the screenshots
// (e2e/landing-shots.spec.ts in the frontend), whose people join the room
// over LiveKit before it comes.
//
// Running it again deletes every demo account (@demo.example.test), what they
// own and wrote, and builds the world anew.
import '../config/load-env'
import { randomBytes } from 'node:crypto'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../../generated/prisma/client'
import { Argon2PasswordHasher } from '@/modules/auth/infrastructure/adapters/argon2-password-hasher.adapter'
import { Permission } from '@/modules/permissions'
import { serverPlan } from '@/modules/servers/domain/server-templates'
import { nameKey } from '@/modules/servers/domain/name-key'
import { PrismaServerRepository } from '@/modules/servers/infrastructure/persistence/prisma-server.repository'
import type { PrismaService } from '@/shared/infrastructure/persistence/database/prisma.service'
import { localDateOf, nextDayStart } from '@/modules/study/domain/study-time.rules'
import { foldForSearch } from '@/modules/tasks/domain/task-text.rules'
import { normaliseEmoji } from '@/modules/messaging/domain/reaction.rules'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** Where every demo account's email ends: what a run deletes first. */
export const DEMO_DOMAIN = 'demo.example.test'
/** Everyone's zone and language, as in the story. */
export const DEMO_ZONE = 'Asia/Ho_Chi_Minh'

/** The people of the story, An first (README › Bộ dữ liệu mẫu). */
export const PEOPLE = {
    an: { username: 'an.nguyen', name: 'An' },
    binh: { username: 'binh.tran', name: 'Bình' },
    chi: { username: 'chi.le', name: 'Chi' },
    dung: { username: 'dung.pham', name: 'Dũng' },
    giang: { username: 'giang.vo', name: 'Giang' },
    ha: { username: 'ha.nguyen', name: 'Hà' },
    khanh: { username: 'khanh.le', name: 'Khánh' },
    lan: { username: 'lan.vu', name: 'Lan' },
    mai: { username: 'mai.tran', name: 'Mai' },
    minh: { username: 'minh.do', name: 'Minh' },
    nam: { username: 'nam.ho', name: 'Nam' },
    tuan: { username: 'tuan.hoang', name: 'Tuấn' },
    phong: { username: 'phong.vu', name: 'Phong' }
} as const
export type Who = keyof typeof PEOPLE

export const emailOf = (who: Who): string => `${PEOPLE[who].username}@${DEMO_DOMAIN}`

/** The nine in the room, An the Host. The ring seats them in LiveKit's order, after the Host. */
export const IN_ROOM: Who[] = ['an', 'binh', 'chi', 'dung', 'giang', 'ha', 'khanh', 'lan', 'mai']

/** What the room's clock shows at the story's moment: 18:42 left of round 2's focus. */
export const LEFT_MS = (18 * 60 + 42) * 1000

/**
 * The room's session, from the story's moment (`anchor`): round 2 of a 25/5
 * cycle, 18:42 left, so it began 6:18 ago and the session 36:18 ago (21:11
 * against 21:47). Round 1 was counted when it ended, round 2 from its start.
 */
export function roomSessionTimes(anchor: number) {
    const phaseEndsAt = anchor + LEFT_MS
    const phaseStartedAt = phaseEndsAt - 25 * MINUTE
    const startedAt = phaseStartedAt - 30 * MINUTE
    return { startedAt, phaseStartedAt, phaseEndsAt }
}

/** Seconds of round 1 every one of the nine has counted. */
export const ROUND_ONE_SECONDS = 25 * 60

/**
 * An's focus minutes by day, today first (offset 0). Today: what is counted
 * so far, the Solo of 14 minutes and round 1; round 2 runs on to 45. Then the
 * story's week (C-47 history below), the week before it, two full weeks (the
 * longest streak, 14 days), and ten weeks with a day off each, so that all the
 * days together sum to 86 hours.
 */
export function anStudyDays(): { room: number; solo: number }[] {
    const days = [
        { room: 25, solo: 14 },
        { room: 45, solo: 0 },
        { room: 25, solo: 35 },
        { room: 35, solo: 0 },
        { room: 0, solo: 40 },
        { room: 50, solo: 0 },
        { room: 0, solo: 0 },
        ...[25, 0, 35, 30, 0, 25, 0].map((room) => ({ room, solo: 0 })),
        ...Array.from({ length: 14 }, () => ({ room: 45, solo: 15 }))
    ]
    let full = 0
    for (let offset = 28; offset < 98; offset++) {
        if ((offset - 28) % 7 === 0) days.push({ room: 0, solo: 0 })
        else days.push({ room: full++ < 36 ? 66 : 65, solo: 0 })
    }
    return days
}

/** A run is the days in a row of 15 minutes or more (REQ-STUDY-07); the current one ends today. */
export function streakOf(days: { room: number; solo: number }[]): { current: number; longest: number } {
    const qualifies = days.map(({ room, solo }) => room + solo >= 15)
    let current = 0
    while (current < qualifies.length && qualifies[current]) current++
    let longest = 0
    let run = 0
    for (const day of qualifies) {
        run = day ? run + 1 : 0
        longest = Math.max(longest, run)
    }
    return { current, longest }
}

/** A UUIDv7 made at `ms`: ids of messages and items are in time order (ARCHITECTURE 2.4). */
export function uuidV7At(ms: number): string {
    const bytes = randomBytes(16)
    bytes.writeUIntBE(ms, 0, 6)
    bytes[6] = (bytes[6] & 0x0f) | 0x70
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    const hex = bytes.toString('hex')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** Midnight of the day `offset` days before the anchor's, in the demo zone. */
const dayStart = (anchor: number, offset: number): number =>
    nextDayStart(new Date(anchor - (offset + 1) * DAY), DEMO_ZONE).getTime()

/** `hh:mm` on the day `offset` days before the anchor's (the zone has no daylight saving). */
const at = (anchor: number, offset: number, hours: number, minutes = 0): number =>
    dayStart(anchor, offset) + hours * HOUR + minutes * MINUTE

const dateColumn = (anchor: number, offset: number): Date =>
    new Date(`${localDateOf(new Date(dayStart(anchor, offset)), DEMO_ZONE)}T00:00:00Z`)

type Db = PrismaClient
type Ids = Record<Who, string>

async function deleteOldWorld(prisma: Db): Promise<void> {
    // A real account with a demo username stops the run before anything is deleted.
    const taken = await prisma.user.findMany({
        where: {
            username: { in: Object.values(PEOPLE).map(({ username }) => username), mode: 'insensitive' },
            NOT: { email: { endsWith: `@${DEMO_DOMAIN}` } }
        },
        select: { username: true }
    })
    if (taken.length > 0) {
        throw new Error(
            `Usernames of the demo world taken by other accounts: ${taken.map((user) => user.username).join(', ')}`
        )
    }
    const users = await prisma.user.findMany({
        where: { email: { endsWith: `@${DEMO_DOMAIN}` } },
        select: { id: true }
    })
    const ids = users.map(({ id }) => id)
    if (ids.length === 0) return
    const servers = await prisma.server.findMany({ where: { ownerId: { in: ids } }, select: { id: true } })
    const serverIds = servers.map(({ id }) => id)
    // Rows that keep a person (Restrict) or name a server without a key.
    await prisma.focusSession.deleteMany({ where: { serverId: { in: serverIds } } })
    await prisma.notification.deleteMany({ where: { OR: [{ actorId: { in: ids } }, { userId: { in: ids } }] } })
    await prisma.taskEvent.deleteMany({ where: { actorId: { in: ids } } })
    await prisma.task.deleteMany({ where: { creatorId: { in: ids } } })
    await prisma.attachment.deleteMany({ where: { uploaderId: { in: ids } } })
    await prisma.message.deleteMany({ where: { authorId: { in: ids } } })
    await prisma.reportTarget.deleteMany({ where: { userId: { in: ids } } })
    await prisma.report.deleteMany({ where: { reporterId: { in: ids } } })
    await prisma.server.deleteMany({ where: { id: { in: serverIds } } })
    // Direct messages of pnpm demo:seed: the channel row has no server to go with.
    await prisma.channel.deleteMany({
        where: { dm: { OR: [{ userLowId: { in: ids } }, { userHighId: { in: ids } }] } }
    })
    await prisma.user.deleteMany({ where: { id: { in: ids } } })
}

async function createPeople(prisma: Db, password: string, now: Date): Promise<Ids> {
    const passwordHash = await new Argon2PasswordHasher().hash(password)
    const ids = {} as Ids
    for (const who of Object.keys(PEOPLE) as Who[]) {
        const { username, name } = PEOPLE[who]
        const user = await prisma.user.create({
            data: {
                email: emailOf(who),
                username,
                displayName: name,
                completedAt: now,
                termsAcceptedAt: now,
                credential: { create: { passwordHash } },
                settings: { create: { timezone: DEMO_ZONE, language: 'vi', theme: 'dark' } }
            },
            select: { id: true }
        })
        ids[who] = user.id
    }
    return ids
}

async function createServer(
    prisma: Db,
    ids: Ids,
    owner: Who,
    name: string,
    template: 'study' | 'standard',
    members: Who[],
    joined: number
): Promise<{ id: string; channel: (name: string) => string; role: (name: string) => string }> {
    const servers = new PrismaServerRepository(prisma as unknown as PrismaService)
    const made = await servers.create({ ownerId: ids[owner], name, plan: serverPlan(template), maxServers: 100 })
    const serverId = made!.serverId
    // Joined long before the story: only what came after joining can be unread.
    await prisma.member.updateMany({ where: { serverId }, data: { joinedAt: new Date(joined) } })
    await prisma.member.createMany({
        data: members.map((who, index) => ({
            serverId,
            userId: ids[who],
            joinedAt: new Date(joined + (index + 1) * 1000)
        }))
    })
    const channels = await prisma.channel.findMany({ where: { serverId }, select: { id: true, name: true } })
    const roles = await prisma.role.findMany({ where: { serverId }, select: { id: true, name: true } })
    return {
        id: serverId,
        channel: (channelName) => channels.find((channel) => channel.name === channelName)!.id,
        role: (roleName) => roles.find((role) => role.name === roleName)!.id
    }
}

type Server = Awaited<ReturnType<typeof createServer>>

interface Line {
    server: Server
    channel: string
    by: Who
    at: number
    content: string | ((ids: Ids) => string)
    key?: string
    replyTo?: string
    mentions?: Who[]
    reactions?: Record<string, Who[]>
}

async function writeMessages(prisma: Db, ids: Ids, lines: Line[]): Promise<Map<string, string>> {
    const keyed = new Map<string, string>()
    for (const line of [...lines].sort((a, b) => a.at - b.at)) {
        const id = uuidV7At(line.at)
        const channelId = line.server.channel(line.channel)
        await prisma.message.create({
            data: {
                id,
                channelId,
                authorId: ids[line.by],
                content: typeof line.content === 'string' ? line.content : line.content(ids),
                replyToId: line.replyTo ? keyed.get(line.replyTo) : null,
                createdAt: new Date(line.at)
            }
        })
        if (line.key) keyed.set(line.key, id)
        for (const who of line.mentions ?? []) {
            await prisma.messageMention.create({ data: { messageId: id, channelId, userId: ids[who] } })
        }
        for (const [emoji, people] of Object.entries(line.reactions ?? {})) {
            await prisma.reaction.createMany({
                data: people.map((who, index) => ({
                    messageId: id,
                    emoji: normaliseEmoji(emoji)!,
                    userId: ids[who],
                    createdAt: new Date(line.at + (index + 1) * MINUTE)
                }))
            })
        }
    }
    return keyed
}

async function main(): Promise<void> {
    if (process.env.NODE_ENV === 'production') {
        throw new Error('Refusing to build the demo world with NODE_ENV=production')
    }
    const password = process.env.DEMO_PASSWORD
    if (!password) throw new Error('Set DEMO_PASSWORD, the password every demo account signs in with')
    const lead = Number(process.env.DEMO_LEAD_SECONDS ?? 150)
    if (!Number.isInteger(lead) || lead < 30 || lead > 300) throw new Error('DEMO_LEAD_SECONDS must be 30 to 300')

    const now = new Date(Math.floor(Date.now() / 1000) * 1000)
    // The story's moment (21:47 in the specs): the room's clock shows 18:42 then.
    const anchor = now.getTime() + lead * 1000
    const room = roomSessionTimes(anchor)
    // Today's Solo begins an hour and 14 minutes before the session: all of today's story on one day.
    const soloStart = room.startedAt - 74 * MINUTE
    if (localDateOf(new Date(soloStart), DEMO_ZONE) !== localDateOf(new Date(anchor), DEMO_ZONE)) {
        throw new Error(`Today's story starts before midnight in ${DEMO_ZONE}: run it after 02:00 there`)
    }

    const pool = new Pool({ connectionString: process.env.DATABASE_URL })
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
    try {
        await deleteOldWorld(prisma)
        const ids = await createPeople(prisma, password, now)
        const t = anchor - 60 * DAY

        // Servers, in the order An joined them (the rail's order), two months before.
        const everyone = Object.keys(PEOPLE).filter((who) => who !== 'an') as Who[]
        const ot = await createServer(prisma, ids, 'an', 'Ôn thi Giải tích 2', 'study', everyone, t)
        const nd = await createServer(
            prisma,
            ids,
            'lan',
            'Nhóm đồ án Mobile',
            'study',
            ['an', 'binh', 'mai', 'minh', 'nam'],
            t + DAY
        )
        const cg = await createServer(
            prisma,
            ids,
            'phong',
            'CLB Guitar PTIT',
            'standard',
            ['an', 'tuan', 'khanh'],
            t + 2 * DAY
        )

        // Roles of "Ôn thi Giải tích 2": Quản trị > Trưởng nhóm > Điều phối phòng học > @everyone.
        await prisma.role.update({ where: { id: ot.role('Trưởng nhóm') }, data: { position: 2 } })
        const coordinator = await prisma.role.create({
            data: {
                serverId: ot.id,
                name: 'Điều phối phòng học',
                nameKey: nameKey('Điều phối phòng học'),
                permissions: Permission.MANAGE_STUDY_ROOMS | Permission.MANAGE_CHANNELS,
                position: 1
            }
        })
        const admin = await prisma.role.create({
            data: {
                serverId: ot.id,
                name: 'Quản trị',
                nameKey: nameKey('Quản trị'),
                permissions: Permission.ADMINISTRATOR,
                position: 3
            }
        })
        await prisma.memberRole.createMany({
            data: [
                { serverId: ot.id, userId: ids.binh, roleId: ot.role('Trưởng nhóm') },
                { serverId: ot.id, userId: ids.chi, roleId: coordinator.id },
                { serverId: ot.id, userId: ids.tuan, roleId: admin.id }
            ]
        })

        // The chat of that evening; minutes before the story's moment.
        const ago = (minutes: number) => anchor - minutes * MINUTE
        const keyed = await writeMessages(prisma, ids, [
            {
                server: ot,
                channel: 'thong-bao',
                by: 'an',
                at: ago(26 * 60),
                content: 'Tuần này ôn chương 4, mỗi tối vào Phòng học im lặng nhé.'
            },
            {
                server: ot,
                channel: 'tai-lieu',
                by: 'khanh',
                at: ago(102.5),
                content: 'Đề cương ôn tập Giải tích 2, chương 1 đến 4.'
            },
            {
                server: ot,
                channel: 'hoi-dap',
                by: 'ha',
                at: ago(24 * 60 + 30),
                content: 'Có ai ôn chương 3 cùng mình không?'
            },
            {
                server: ot,
                channel: 'hoi-dap',
                by: 'giang',
                at: ago(24 * 60 + 28),
                content: 'Mình tham gia, vào Phòng học im lặng nhé.'
            },
            {
                server: ot,
                channel: 'hoi-dap',
                by: 'binh',
                at: ago(105),
                content: 'Mọi người ơi, câu 3 đề giữa kỳ năm ngoái giải thế nào vậy?'
            },
            {
                server: ot,
                channel: 'hoi-dap',
                by: 'chi',
                at: ago(103),
                key: 'chi',
                content: 'Đổi sang tọa độ cực rồi tính tích phân kép là ra nhé'
            },
            {
                server: ot,
                channel: 'hoi-dap',
                by: 'khanh',
                at: ago(102),
                content: () => `Mình vừa gửi đề cương ôn tập vào <#${ot.channel('tai-lieu')}>, mọi người xem nhé`
            },
            {
                server: ot,
                channel: 'hoi-dap',
                by: 'dung',
                at: ago(101),
                replyTo: 'chi',
                content: 'Cảm ơn Chi, mình ra 8π/3 rồi',
                reactions: { '👍': ['an', 'binh', 'chi'], '🎉': ['khanh'] }
            },
            {
                server: ot,
                channel: 'hoi-dap',
                by: 'binh',
                at: ago(97),
                key: 'binh',
                mentions: ['an'],
                content: (people) => `<@${people.an}> lát nữa vào Phòng học im lặng ôn tiếp nhé`
            },
            { server: ot, channel: 'hoi-dap', by: 'an', at: ago(96), key: 'an', content: 'Ok, mình vào sớm giữ chỗ' },
            {
                server: ot,
                channel: 'hoi-dap',
                by: 'tuan',
                at: ago(2),
                content: 'Câu 4 đổi cận thế nào vậy mọi người? Mình kẹt ở bước tìm miền D.'
            },
            {
                server: nd,
                channel: 'hoi-dap',
                by: 'lan',
                at: ago(180),
                key: 'lan',
                mentions: ['an'],
                content: (people) => `<@${people.an}> xem giúp mình màn đăng nhập nhé, vẫn còn lỗi`
            },
            {
                server: nd,
                channel: 'hoi-dap',
                by: 'minh',
                at: ago(50),
                key: 'minh',
                mentions: ['an'],
                content: (people) => `<@${people.an}> mai nhóm họp mấy giờ?`
            },
            {
                server: cg,
                channel: 'chung',
                by: 'phong',
                at: ago(30),
                content: 'Cuối tuần này CLB tập bài mới nha mọi người'
            }
        ])

        // What An has read: everything of "Ôn thi Giải tích 2" up to their own reply (Tuấn's is new).
        const lastIn = async (channelId: string) =>
            (await prisma.message.findFirst({ where: { channelId }, orderBy: { id: 'desc' }, select: { id: true } }))!
                .id
        await prisma.readState.createMany({
            data: [
                { userId: ids.an, channelId: ot.channel('hoi-dap'), lastReadId: keyed.get('an')! },
                {
                    userId: ids.an,
                    channelId: ot.channel('thong-bao'),
                    lastReadId: await lastIn(ot.channel('thong-bao'))
                },
                { userId: ids.an, channelId: ot.channel('tai-lieu'), lastReadId: await lastIn(ot.channel('tai-lieu')) }
            ]
        })

        // Tasks: the To-do page's groups (S-TASK-04), due at 23:59 of their day.
        const due = (offset: number) => new Date(at(anchor, offset, 23, 59))
        const tasks: {
            server: Server
            by: Who
            title: string
            due?: number
            to: Who[]
            status?: 'doing' | 'done'
            doneDaysAgo?: number
        }[] = [
            { server: nd, by: 'lan', title: 'Sửa lỗi đăng nhập', due: 2, to: ['an', 'lan'], status: 'doing' },
            { server: ot, by: 'an', title: 'Ôn chương 4 — tích phân bội', due: 0, to: ['an', 'chi'] },
            { server: nd, by: 'mai', title: 'Cập nhật tiến độ tuần', due: 0, to: ['an', 'mai'] },
            { server: ot, by: 'binh', title: 'Nộp báo cáo giữa kỳ', due: -5, to: ['an', 'binh'] },
            {
                server: nd,
                by: 'lan',
                title: 'Chuẩn bị demo cuối kỳ',
                due: -18,
                to: ['an', 'binh', 'lan', 'minh', 'nam']
            },
            { server: ot, by: 'an', title: 'Làm slide thuyết trình', to: [] },
            { server: ot, by: 'an', title: 'Tổng hợp công thức chương 3', to: ['an'], status: 'done', doneDaysAgo: 2 },
            { server: ot, by: 'binh', title: 'Chia nhóm ôn tập', to: ['an', 'binh'], status: 'done', doneDaysAgo: 4 },
            { server: nd, by: 'lan', title: 'Vẽ sơ đồ màn hình', to: ['an'], status: 'done', doneDaysAgo: 3 }
        ]
        const taskIds = new Map<string, string>()
        const assignedAt = new Map<string, number>()
        for (const [index, task] of tasks.entries()) {
            const createdAt = anchor - 7 * DAY + index * HOUR
            const made = await prisma.task.create({
                data: {
                    id: uuidV7At(createdAt),
                    serverId: task.server.id,
                    channelId: task.server.channel('viec-nhom'),
                    creatorId: ids[task.by],
                    title: task.title,
                    titleSearch: foldForSearch(task.title),
                    status: task.status ?? 'todo',
                    dueAt: task.due === undefined ? null : due(task.due),
                    completedAt: task.doneDaysAgo === undefined ? null : new Date(at(anchor, task.doneDaysAgo, 21)),
                    createdAt: new Date(createdAt),
                    assignees: {
                        create: task.to.map((who) => ({ userId: ids[who], assignedAt: new Date(createdAt) }))
                    },
                    events: {
                        create: [
                            {
                                id: uuidV7At(createdAt),
                                actorId: ids[task.by],
                                kind: 'created',
                                data: {},
                                createdAt: new Date(createdAt)
                            }
                        ]
                    }
                },
                select: { id: true }
            })
            taskIds.set(task.title, made.id)
            assignedAt.set(task.title, createdAt)
        }

        // An's inbox: four unread (two mentions, two tasks), Bình's mention read when An answered.
        const items = [
            {
                type: 'mention' as const,
                server: ot,
                channel: 'hoi-dap',
                message: 'binh',
                by: 'binh' as Who,
                at: ago(97),
                read: true
            },
            {
                type: 'task_assigned' as const,
                server: nd,
                task: 'Chuẩn bị demo cuối kỳ',
                by: 'lan' as Who,
                at: assignedAt.get('Chuẩn bị demo cuối kỳ')!
            },
            {
                type: 'task_assigned' as const,
                server: nd,
                task: 'Cập nhật tiến độ tuần',
                by: 'mai' as Who,
                at: assignedAt.get('Cập nhật tiến độ tuần')!
            },
            {
                type: 'mention' as const,
                server: nd,
                channel: 'hoi-dap',
                message: 'lan',
                by: 'lan' as Who,
                at: ago(180)
            },
            {
                type: 'mention' as const,
                server: nd,
                channel: 'hoi-dap',
                message: 'minh',
                by: 'minh' as Who,
                at: ago(50)
            }
        ]
        for (const item of items) {
            const task = 'task' in item ? tasks.find((one) => one.title === item.task)! : null
            await prisma.notification.create({
                data: {
                    id: uuidV7At(item.at),
                    userId: ids.an,
                    type: item.type,
                    serverId: item.server.id,
                    channelId: item.server.channel(task ? 'viec-nhom' : (item as { channel: string }).channel),
                    ...(task
                        ? {
                              taskId: taskIds.get(task.title)!,
                              data: {
                                  title: task.title,
                                  dueAt: task.due === undefined ? null : due(task.due).toISOString()
                              }
                          }
                        : {
                              messageId: keyed.get((item as { message: string }).message)!,
                              data: { reason: 'user', roleId: null }
                          }),
                    actorId: ids[item.by],
                    readAt: 'read' in item && item.read ? new Date(item.at + MINUTE) : null,
                    createdAt: new Date(item.at)
                }
            })
        }

        // An's days of study and streak (C-47, C-48).
        const days = anStudyDays()
        await prisma.dailyStudy.createMany({
            data: days
                .map(({ room: roomMinutes, solo }, offset) => ({
                    userId: ids.an,
                    localDate: dateColumn(anchor, offset),
                    roomSeconds: roomMinutes * 60,
                    soloSeconds: solo * 60,
                    focusedSeconds: (roomMinutes + solo) * 60
                }))
                .filter(({ focusedSeconds }) => focusedSeconds > 0)
        })
        const { current, longest } = streakOf(days)
        await prisma.streak.create({
            data: { userId: ids.an, current, longest, lastQualifiedDate: dateColumn(anchor, 0) }
        })

        // The history of the story's week (S-STUDY-03): sessions that ended, with An's place in each.
        const rooms = { silent: ot.channel('Phòng học im lặng'), group: ot.channel('Phòng thảo luận nhóm') }
        const past: {
            offset: number
            from: [number, number]
            to: [number, number]
            minutes: number
            room?: keyof typeof rooms
        }[] = [
            { offset: 1, from: [20, 0], to: [20, 50], minutes: 45, room: 'silent' },
            { offset: 2, from: [21, 0], to: [21, 30], minutes: 25, room: 'group' },
            { offset: 2, from: [14, 0], to: [14, 35], minutes: 35 },
            { offset: 3, from: [20, 30], to: [21, 10], minutes: 35, room: 'silent' },
            { offset: 4, from: [19, 0], to: [19, 40], minutes: 40 },
            { offset: 5, from: [20, 0], to: [20, 55], minutes: 50, room: 'silent' }
        ]
        const ended = past.map(({ offset, from, to, minutes, room: inRoom }) => ({
            start: at(anchor, offset, ...from),
            end: at(anchor, offset, ...to),
            minutes,
            room: inRoom
        }))
        ended.push({ start: soloStart, end: soloStart + 14 * MINUTE, minutes: 14, room: undefined })
        for (const { start, end, minutes, room: inRoom } of ended) {
            await prisma.focusSession.create({
                data: {
                    id: uuidV7At(start),
                    ...(inRoom
                        ? {
                              kind: 'room',
                              serverId: ot.id,
                              channelId: rooms[inRoom],
                              hostId: ids.an,
                              focusMinutes: 25,
                              shortBreakMinutes: 5
                          }
                        : { kind: 'solo', userId: ids.an, focusMinutes: 50, shortBreakMinutes: 10 }),
                    status: 'ended',
                    phase: 'focus',
                    phaseIndex: inRoom && end - start > 30 * MINUTE ? 2 : 0,
                    phaseStartedAt: new Date(start),
                    startedAt: new Date(start),
                    endedAt: new Date(end),
                    endedReason: 'stopped',
                    stretches: { create: { startedAt: new Date(start), endedAt: new Date(end) } },
                    participations: {
                        create: {
                            userId: ids.an,
                            joinedAt: new Date(start),
                            leftAt: new Date(end),
                            countedUntil: new Date(end),
                            seconds: minutes * 60
                        }
                    }
                }
            })
        }

        // The session running now: the nine in the room, round 1 counted for each (REQ-STUDY-04).
        await prisma.focusSession.create({
            data: {
                id: uuidV7At(room.startedAt),
                kind: 'room',
                serverId: ot.id,
                channelId: rooms.silent,
                hostId: ids.an,
                focusMinutes: 25,
                shortBreakMinutes: 5,
                status: 'running',
                phase: 'focus',
                phaseIndex: 2,
                phaseStartedAt: new Date(room.phaseStartedAt),
                phaseEndsAt: new Date(room.phaseEndsAt),
                version: 2,
                startedAt: new Date(room.startedAt),
                stretches: { create: { startedAt: new Date(room.startedAt) } },
                participations: {
                    create: IN_ROOM.map((who) => ({
                        userId: ids[who],
                        joinedAt: new Date(room.startedAt),
                        countedUntil: new Date(room.phaseStartedAt),
                        seconds: ROUND_ONE_SECONDS
                    }))
                }
            }
        })
        await prisma.dailyStudy.createMany({
            data: IN_ROOM.filter((who) => who !== 'an').map((who) => ({
                userId: ids[who],
                localDate: dateColumn(anchor, 0),
                roomSeconds: ROUND_ONE_SECONDS,
                focusedSeconds: ROUND_ONE_SECONDS
            }))
        })
        // Who is in the room until each joins over LiveKit, from the run: the minute's check
        // (voice-reconcile) keeps a row LiveKit does not list for a minute after it joined, and a
        // real join, later than the row, takes its place. One who has not joined by then is away for
        // a while (the sweep), and back on joining.
        await prisma.voiceState.createMany({
            data: IN_ROOM.map((who) => ({
                userId: ids[who],
                channelId: rooms.silent,
                participantSid: `demo-${PEOPLE[who].username}`,
                joinedAt: now,
                micOn: who === 'binh',
                cameraOn: who === 'chi'
            }))
        })

        const clock = new Intl.DateTimeFormat('en-GB', { timeZone: DEMO_ZONE, timeStyle: 'medium' })
        console.log(`✓ Demo world ready: ${Object.keys(PEOPLE).length} accounts (${emailOf('an')} …), 3 servers`)
        console.log(`  The room shows 18:42 at ${clock.format(new Date(anchor))} (${DEMO_ZONE}), in ${lead} s`)
    } finally {
        await prisma.$disconnect()
        await pool.end()
    }
}

if (require.main === module) {
    main().catch((error: Error) => {
        console.error(`✗ ${error.message}`)
        process.exit(1)
    })
}
