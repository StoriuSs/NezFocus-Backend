// Demo data for showing NezFocus Web to a mentor, on top of the demo world
// (src/bootstrap/demo-world.ts): a week of chat in the three servers, friends
// and direct messages with calls, then the common edge cases made through the
// real API so every rule and event runs: a link preview, an invite card, a
// channel chip, an edit, a deleted message with an answer to it, a pin, a
// report, a timeout, a kick, a leave, a ban that deletes a day of messages, a
// block, pending friend requests and a deleted account.
//
//   DEMO_PASSWORD='...' pnpm demo:seed
//
// Runs `pnpm demo:world` first (which deletes and rebuilds the demo accounts),
// then this file. The API must be running (pnpm start:dev, or
// pandacode-run.sh), with its queues: link previews and the deleted-accounts
// sweep run there. The past (the week of chat, the calls) goes straight into
// the database, as in demo-world.ts; what happens "now" goes through the API.
// For throwaway environments only; it refuses to run in production.
import '../src/config/load-env'
import { Pool } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { Queue } from 'bullmq'
import { PrismaClient } from '../generated/prisma/client'
import { Argon2PasswordHasher } from '@/modules/auth/infrastructure/adapters/argon2-password-hasher.adapter'
import { normaliseEmoji } from '@/modules/messaging/domain/reaction.rules'
import { DEMO_DOMAIN, DEMO_ZONE, emailOf, PEOPLE, uuidV7At, type Who } from '@/bootstrap/demo-world'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const API = (process.env.DEMO_API_URL ?? 'http://localhost:8888/api/v1').replace(/\/$/, '')
const SITE = (process.env.FRONTEND_URL ?? 'http://localhost:3001').replace(/\/$/, '')

/** People only this script makes: each ends in one edge case. */
const EXTRAS = {
    quan: { username: 'quan.bui', name: 'Quân' }, // deletes the account
    viet: { username: 'viet.ngo', name: 'Việt' }, // banned, a day of messages deleted
    son: { username: 'son.dang', name: 'Sơn' }, // leaves the server
    hieu: { username: 'hieu.ly', name: 'Hiếu' }, // kicked
    tu: { username: 'tu.mac', name: 'Tú' } // timed out, reported
} as const
type Extra = keyof typeof EXTRAS
type Person = Who | Extra
type Ids = Record<Person, string>

const db = () => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL })
    return { pool, prisma: new PrismaClient({ adapter: new PrismaPg(pool) }) }
}
type Db = PrismaClient

/** A small seeded random, so every run writes the same week. */
function randomFrom(seed: number) {
    let state = seed
    const next = () => {
        state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296
        return state / 4_294_967_296
    }
    return {
        next,
        pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!,
        between: (low: number, high: number) => low + Math.floor(next() * (high - low + 1))
    }
}

// ─── The API ────────────────────────────────────────────────────────────────

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function call<T = Record<string, unknown>>(
    token: string | null,
    method: string,
    path: string,
    body?: object
): Promise<T> {
    const response = await fetch(`${API}${path}`, {
        method,
        headers: {
            'Content-Type': 'application/json',
            Origin: SITE,
            'Idempotency-Key': crypto.randomUUID(),
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: body ? JSON.stringify(body) : undefined
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text.slice(0, 300)}`)
    if (!text) return {} as T
    const json = JSON.parse(text) as { data?: T }
    return (json.data ?? json) as T
}

async function signIn(email: string, password: string): Promise<string> {
    const answer = await call<{ access_token: string }>(null, 'POST', '/auth/login', { email, password })
    return answer.access_token
}

/** Sends as a person, slower than the sending limit (5 in 5 s per channel). */
async function say(token: string, channelId: string, content: string, replyToId?: string): Promise<string> {
    const message = await call<{ id: string }>(token, 'POST', `/channels/${channelId}/messages`, {
        content,
        nonce: crypto.randomUUID(),
        ...(replyToId ? { reply_to_id: replyToId } : {})
    })
    await sleep(1_100)
    return message.id
}

// ─── The people ─────────────────────────────────────────────────────────────

async function peopleOfTheWorld(prisma: Db): Promise<Record<Who, string>> {
    const ids = {} as Record<Who, string>
    for (const who of Object.keys(PEOPLE) as Who[]) {
        const user = await prisma.user.findFirst({
            where: { email: emailOf(who), deletedAt: null },
            select: { id: true }
        })
        if (!user) throw new Error(`No ${emailOf(who)}: run pnpm demo:world first`)
        ids[who] = user.id
    }
    return ids
}

async function createExtras(prisma: Db, password: string, now: Date): Promise<Record<Extra, string>> {
    const passwordHash = await new Argon2PasswordHasher().hash(password)
    const ids = {} as Record<Extra, string>
    for (const who of Object.keys(EXTRAS) as Extra[]) {
        const { username, name } = EXTRAS[who]
        const user = await prisma.user.create({
            data: {
                email: `${username}@${DEMO_DOMAIN}`,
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

interface ServerOf {
    id: string
    channel: (name: string) => string
}

async function serverNamed(prisma: Db, name: string, ownerId: string): Promise<ServerOf> {
    const server = await prisma.server.findFirst({ where: { name, ownerId, deletedAt: null }, select: { id: true } })
    if (!server) throw new Error(`No server "${name}": run pnpm demo:world first`)
    const channels = await prisma.channel.findMany({ where: { serverId: server.id }, select: { id: true, name: true } })
    return {
        id: server.id,
        channel: (channelName) => channels.find((channel) => channel.name === channelName)!.id
    }
}

// ─── The past: a week of chat, written straight into the database ───────────

interface Past {
    channelId: string
    by: Person
    at: number
    content: string
    replyTo?: number
    reactions?: Record<string, Person[]>
}

async function writePast(prisma: Db, ids: Ids, lines: Past[]): Promise<string[]> {
    const made: string[] = []
    const used = new Set<number>()
    for (const line of lines) {
        let at = line.at
        while (used.has(at)) at += 1
        used.add(at)
        const id = uuidV7At(at)
        await prisma.message.create({
            data: {
                id,
                channelId: line.channelId,
                authorId: ids[line.by],
                content: line.content,
                replyToId: line.replyTo === undefined ? null : made[line.replyTo],
                createdAt: new Date(at)
            }
        })
        made.push(id)
        for (const [emoji, people] of Object.entries(line.reactions ?? {})) {
            await prisma.reaction.createMany({
                data: people.map((who, index) => ({
                    messageId: id,
                    emoji: normaliseEmoji(emoji)!,
                    userId: ids[who],
                    createdAt: new Date(at + (index + 1) * MINUTE)
                }))
            })
        }
    }
    return made
}

const CALCULUS_QUESTIONS = [
    'Tích phân kép trên miền tròn thì đổi sang tọa độ cực luôn hả mọi người?',
    'Jacobian của phép đổi biến tọa độ cầu là bao nhiêu nhỉ?',
    'Định lý Green áp dụng được khi đường cong không kín không?',
    'Ai giải thích giúp mình điều kiện tích phân đường không phụ thuộc đường đi với',
    'Bài 3.12 sách bài tập ra kết quả âm có sao không?',
    'Tích phân mặt loại 2 thì hướng pháp tuyến chọn thế nào?',
    'Chuỗi lũy thừa này bán kính hội tụ tính kiểu gì vậy?',
    'Đề giữa kỳ năm ngoái có phần tích phân bội ba không?',
    'Có ai có slide chương 5 của cô không, mình bị thiếu buổi',
    'Đổi thứ tự lấy tích phân bài 2.7 vẽ miền D thế nào mới đúng?',
    'Công thức Gauss–Ostrogradsky khác Stokes chỗ nào vậy?',
    'Tuần sau thi giữa kỳ phòng nào nhỉ?'
] as const
const CALCULUS_ANSWERS = [
    'Đúng rồi, r chạy từ 0 đến bán kính, nhớ nhân thêm r nhé',
    'Là ρ² sin φ, mình hay quên cái sin φ này',
    'Không được, phải là đường cong kín và định hướng dương',
    'Khi P_y = Q_x trên miền đơn liên là được',
    'Âm cũng bình thường, tích phân đường loại 2 có hướng mà',
    'Chọn theo đề, thường là pháp tuyến hướng ra ngoài',
    'Dùng tiêu chuẩn tỉ số d’Alembert là nhanh nhất',
    'Có một câu, chiếm 2 điểm',
    'Mình có, để mình gửi vào kênh tài liệu',
    'Vẽ hai đường y = x² và y = 2x trước rồi chiếu xuống trục Ox',
    'Gauss cho mặt kín và thông lượng, Stokes cho mặt có biên là đường cong',
    'Phòng 402 nhà A2, 7h30 sáng nhé'
] as const
const CALCULUS_CHATTER = [
    'Cảm ơn nhé, hiểu rồi 🙏',
    'Tối nay ai vào Phòng học im lặng không?',
    'Mình vào lúc 9h nhé',
    'Ok mọi người, mai ôn tiếp chương sau',
    'Bài này mình cũng sai y chang 😅',
    'Ai làm xong bài tập tuần này chưa?',
    'Nhớ nộp bài trước 23h59 nhé',
    'Pomodoro 25/5 hiệu quả thật sự',
    'Mình vừa làm lại, ra đúng đáp án rồi',
    'Có ai cần mình giải thích lại không?'
] as const
const PROJECT_LINES = [
    'Màn đăng nhập mình sửa xong rồi, mọi người pull về test nhé',
    'API lấy danh sách món ăn trả về chậm quá, ai xem giúp',
    'Figma màn hồ sơ cập nhật rồi đó',
    'Sprint này còn 3 task chưa ai nhận',
    'Mình merge nhánh feature/cart vào develop rồi',
    'Build Android bị lỗi Gradle, ai gặp chưa?',
    'Xóa cache rồi build lại là được',
    'Thứ 6 demo với thầy lúc 14h nhé',
    'Ai viết phần báo cáo chương 3?',
    'Mình nhận phần test màn thanh toán',
    'Đã fix bug không load ảnh trên iOS',
    'Nhớ cập nhật README trước khi nộp',
    'Ok, để mình review PR tối nay',
    'Màn giỏ hàng còn lệch padding chút xíu'
] as const
const GUITAR_LINES = [
    'Tuần này tập bài Hơi thở mùa xuân nhé',
    'Ai mượn capo của mình chưa trả vậy 😂',
    'Hợp âm Fa chặn khó quá mọi người ơi',
    'Tập chậm với metronome 60 trước rồi tăng dần',
    'Thứ 7 CLB tập ở phòng sinh hoạt tầng 2',
    'Mình mới thay dây đàn, nghe sáng hẳn',
    'Có ai muốn song ca bài này không?',
    'Video buổi tập hôm qua mình up lên drive rồi'
] as const
const EMOJI = ['👍', '❤️', '😂', '🎉', '🙏'] as const

/** About `perDay` lines a day in one channel, 19:00 to 23:00, over the last week before today. */
function week(
    random: ReturnType<typeof randomFrom>,
    channelId: string,
    people: Person[],
    perDay: number,
    lines: (index: number) => { content: string; answerTo?: boolean },
    dayZero: number
): Past[] {
    const past: Past[] = []
    for (let day = 7; day >= 1; day--) {
        const evening = dayZero - day * DAY + 19 * HOUR
        const count = perDay + random.between(-3, 3)
        for (let index = 0; index < count; index++) {
            const at = evening + Math.floor((index / count) * 4 * HOUR) + random.between(0, 60) * 1000
            const line = lines(past.length)
            const reactions: Record<string, Person[]> = {}
            if (random.next() < 0.3) {
                const emoji = random.pick(EMOJI)
                reactions[emoji] = [...new Set(Array.from({ length: random.between(1, 4) }, () => random.pick(people)))]
            }
            // An answer comes from someone other than who asked.
            const asker = line.answerTo ? past.at(-1)?.by : undefined
            past.push({
                channelId,
                by: random.pick(people.filter((who) => who !== asker)),
                at,
                content: line.content,
                replyTo: line.answerTo && past.length > 0 ? past.length - 1 : undefined,
                reactions
            })
        }
    }
    return past
}

/** Midnight of today in the demo's zone, as ms. */
function todayStart(now: number): number {
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: DEMO_ZONE }).format(new Date(now))
    return new Date(`${date}T00:00:00+07:00`).getTime()
}

async function writeWeek(prisma: Db, ids: Ids, ot: ServerOf, nd: ServerOf, cg: ServerOf, now: number) {
    const random = randomFrom(20_261_201)
    const dayZero = todayStart(now)
    const otPeople: Person[] = [
        'an',
        'binh',
        'chi',
        'dung',
        'giang',
        'ha',
        'khanh',
        'lan',
        'mai',
        'minh',
        'nam',
        'tuan'
    ]
    let question = 0
    const calculus = (index: number) => {
        if (index % 3 === 0) return { content: CALCULUS_QUESTIONS[question++ % CALCULUS_QUESTIONS.length]! }
        if (index % 3 === 1) {
            return { content: CALCULUS_ANSWERS[(question - 1) % CALCULUS_ANSWERS.length]!, answerTo: true }
        }
        return { content: random.pick(CALCULUS_CHATTER) }
    }
    const lines: Past[] = [
        ...week(random, ot.channel('hoi-dap'), otPeople, 18, calculus, dayZero),
        ...week(
            random,
            nd.channel('hoi-dap'),
            ['an', 'binh', 'lan', 'mai', 'minh', 'nam'],
            8,
            () => ({
                content: random.pick(PROJECT_LINES)
            }),
            dayZero
        ),
        ...week(
            random,
            cg.channel('chung'),
            ['an', 'phong', 'tuan', 'khanh'],
            4,
            () => ({
                content: random.pick(GUITAR_LINES)
            }),
            dayZero
        )
    ]
    // The extras, before their edge case: what stays of them afterwards.
    const ask = ot.channel('hoi-dap')
    const extras: Past[] = [
        {
            channelId: ask,
            by: 'quan',
            at: dayZero - 5 * DAY + 20 * HOUR,
            content: 'Mình tổng hợp công thức chương 3 thành 1 trang, ai cần thì hỏi nhé'
        },
        {
            channelId: ask,
            by: 'quan',
            at: dayZero - 4 * DAY + 21 * HOUR,
            content: 'Câu 5 đề 2023 dùng định lý Green là ra trong 3 dòng',
            reactions: { '👍': ['an', 'binh', 'chi', 'ha'] }
        },
        {
            channelId: ask,
            by: 'quan',
            at: dayZero - 2 * DAY + 22 * HOUR,
            content: 'Tối mai mình bận, mọi người ôn trước nhé'
        },
        {
            channelId: ask,
            by: 'son',
            at: dayZero - 6 * DAY + 20 * HOUR,
            content: 'Chào mọi người, mình là Sơn lớp D22CN03'
        },
        {
            channelId: ask,
            by: 'son',
            at: dayZero - 3 * DAY + 21 * HOUR,
            content: 'Mình chuyển sang học lớp tối nên chắc ít vào đây'
        },
        {
            channelId: ask,
            by: 'hieu',
            at: dayZero - 4 * DAY + 20 * HOUR,
            content: 'Có ai bán lại giáo trình Giải tích 2 không ạ'
        },
        {
            channelId: ask,
            by: 'hieu',
            at: dayZero - 1 * DAY + 20 * HOUR,
            content: 'Bán khóa học luyện thi giá rẻ, inbox mình'
        },
        {
            channelId: ask,
            by: 'viet',
            at: dayZero - 3 * DAY + 20 * HOUR,
            content: 'Mình mới vào nhóm, xin chào cả nhà'
        },
        {
            channelId: ask,
            by: 'viet',
            at: now - 3 * HOUR,
            content: 'Nhận làm bài tập thuê, giá sinh viên, nhắn riêng nhé'
        },
        {
            channelId: ask,
            by: 'viet',
            at: now - 3 * HOUR + MINUTE,
            content: 'Link nhận đề thi trước: bit.ly/de-thi-gt2-free'
        },
        {
            channelId: ask,
            by: 'viet',
            at: now - 3 * HOUR + 2 * MINUTE,
            content: 'Ai cần đáp án đề giữa kỳ thì nhắn mình'
        },
        { channelId: ask, by: 'tu', at: dayZero - 2 * DAY + 21 * HOUR, content: 'Bài này dễ mà cũng hỏi à' },
        { channelId: ask, by: 'tu', at: now - 2 * HOUR, content: 'Hỏi câu ngu thế, tự đọc sách đi' }
    ]
    const all = [...lines, ...extras].sort((a, b) => a.at - b.at)
    // Replies point at the line before them in the same channel: keep that after sorting.
    const byChannel = new Map<string, number>()
    const ordered = all.map((line, index) => {
        const previous = byChannel.get(line.channelId)
        byChannel.set(line.channelId, index)
        return { ...line, replyTo: line.replyTo !== undefined && previous !== undefined ? previous : undefined }
    })
    await writePast(prisma, ids, ordered)
    return ordered.length
}

async function joinExtras(prisma: Db, ids: Ids, ot: ServerOf, now: number) {
    await prisma.member.createMany({
        data: (Object.keys(EXTRAS) as Extra[]).map((who, index) => ({
            serverId: ot.id,
            userId: ids[who],
            joinedAt: new Date(now - 20 * DAY + index * HOUR)
        }))
    })
}

// ─── Friends, written straight in: who is whose friend since when ──────────

async function writeFriends(prisma: Db, ids: Ids, now: number) {
    const pair = (a: Person, b: Person) => {
        const [low, high] = [ids[a], ids[b]].sort()
        return { userLowId: low!, userHighId: high! }
    }
    const friends: [Person, Person][] = [
        ['an', 'binh'],
        ['an', 'chi'],
        ['an', 'dung'],
        ['an', 'giang'],
        ['an', 'ha'],
        ['an', 'khanh'],
        ['an', 'lan'],
        ['an', 'mai'],
        ['an', 'minh'],
        ['an', 'tuan'],
        ['an', 'quan'],
        ['binh', 'chi'],
        ['binh', 'dung'],
        ['chi', 'giang'],
        ['lan', 'mai'],
        ['lan', 'minh'],
        ['phong', 'tuan']
    ]
    await prisma.relationship.createMany({
        data: friends.map(([a, b], index) => ({
            ...pair(a, b),
            requesterId: ids[a],
            status: 'accepted' as const,
            createdAt: new Date(now - (40 - index) * DAY),
            acceptedAt: new Date(now - (40 - index) * DAY + HOUR)
        }))
    })
    // Waiting: Nam asked An (incoming), An asked Phong (outgoing).
    await prisma.relationship.createMany({
        data: [
            {
                ...pair('nam', 'an'),
                requesterId: ids.nam,
                note: 'Mình ở nhóm đồ án Mobile nè',
                createdAt: new Date(now - 2 * HOUR)
            },
            { ...pair('an', 'phong'), requesterId: ids.an, createdAt: new Date(now - DAY) }
        ]
    })
}

// ─── Direct messages: opened through the API, their past written in ───────

async function writeDms(prisma: Db, ids: Ids, tokens: Partial<Record<Person, string>>, now: number) {
    const open = async (other: Person) =>
        (await call<{ id: string }>(tokens.an!, 'POST', '/me/dms', { user_id: ids[other] })).id
    const dms = { binh: await open('binh'), chi: await open('chi'), lan: await open('lan'), quan: await open('quan') }
    for (const channelId of Object.values(dms)) {
        await prisma.dmChannel.update({ where: { channelId }, data: { createdAt: new Date(now - 30 * DAY) } })
    }
    const ago = (minutes: number) => now - minutes * MINUTE
    const lines: Past[] = [
        { channelId: dms.binh, by: 'binh', at: ago(3 * 24 * 60), content: 'An ơi mai cho mình mượn vở chương 3 nhé' },
        { channelId: dms.binh, by: 'an', at: ago(3 * 24 * 60 - 5), content: 'Ok, sáng mai mình mang lên lớp' },
        { channelId: dms.binh, by: 'binh', at: ago(3 * 24 * 60 - 6), content: 'Cảm ơn nha 🙏' },
        { channelId: dms.binh, by: 'an', at: ago(2 * 24 * 60), content: 'Bình làm xong bài 4.3 chưa?' },
        {
            channelId: dms.binh,
            by: 'binh',
            at: ago(2 * 24 * 60 - 12),
            content: 'Chưa, kẹt ở bước tham số hóa đường cong'
        },
        { channelId: dms.binh, by: 'an', at: ago(2 * 24 * 60 - 14), content: 'Đặt x = cos t, y = sin t là được' },
        {
            channelId: dms.binh,
            by: 'binh',
            at: ago(2 * 24 * 60 - 30),
            content: 'Ra rồi, cảm ơn An',
            reactions: { '❤️': ['an'] }
        },
        { channelId: dms.binh, by: 'binh', at: ago(26 * 60), content: 'Tối nay vào phòng học lúc 9h nhé' },
        { channelId: dms.binh, by: 'an', at: ago(26 * 60 - 2), content: 'Ok luôn' },
        { channelId: dms.binh, by: 'binh', at: ago(30), content: 'Lát nữa An gọi mình chút được không?' },
        { channelId: dms.chi, by: 'chi', at: ago(5 * 24 * 60), content: 'Chi gửi An file tổng hợp công thức nè' },
        { channelId: dms.chi, by: 'an', at: ago(5 * 24 * 60 - 3), content: 'Tuyệt vời, cảm ơn Chi nhiều' },
        { channelId: dms.chi, by: 'chi', at: ago(24 * 60 + 40), content: 'Tối qua gọi bàn bài tập vui ghê' },
        { channelId: dms.chi, by: 'an', at: ago(24 * 60 + 38), content: 'Hôm sau gọi tiếp nhé' },
        { channelId: dms.lan, by: 'lan', at: ago(4 * 24 * 60), content: 'An review giúp PR màn đăng nhập nhé' },
        { channelId: dms.lan, by: 'an', at: ago(4 * 24 * 60 - 20), content: 'Mình xem rồi, còn 2 comment nhỏ' },
        { channelId: dms.lan, by: 'lan', at: ago(4 * 24 * 60 - 25), content: 'Ok mình sửa luôn' },
        { channelId: dms.quan, by: 'quan', at: ago(6 * 24 * 60), content: 'An ơi mình gửi bản tóm tắt chương 3 nhé' },
        { channelId: dms.quan, by: 'an', at: ago(6 * 24 * 60 - 4), content: 'Cảm ơn Quân, đẹp quá' },
        {
            channelId: dms.quan,
            by: 'quan',
            at: ago(2 * 24 * 60),
            content: 'Mình sắp nghỉ dùng app này, có gì liên hệ qua email nhé'
        }
    ]
    await writePast(prisma, ids, lines)

    // Two calls with Chi: one answered for 23 minutes yesterday, one Chi missed today.
    const calls = [
        {
            caller: 'an' as Person,
            callee: 'chi' as Person,
            at: ago(24 * 60 + 70),
            answered: 23 * 60,
            status: 'ended' as const
        },
        { caller: 'chi' as Person, callee: 'an' as Person, at: ago(90), answered: null, status: 'missed' as const }
    ]
    for (const one of calls) {
        const endedAt = one.answered === null ? one.at + 45_000 : one.at + 5_000 + one.answered * 1000
        const call = await prisma.call.create({
            data: {
                dmChannelId: dms.chi,
                callerId: ids[one.caller],
                calleeId: ids[one.callee],
                status: one.status,
                endReason: one.status === 'missed' ? 'no_answer' : null,
                createdAt: new Date(one.at),
                acceptedAt: one.answered === null ? null : new Date(one.at + 5_000),
                endedAt: new Date(endedAt)
            }
        })
        await prisma.message.create({
            data: {
                id: uuidV7At(endedAt),
                channelId: dms.chi,
                type: 'system',
                systemEvent: 'call_ended',
                systemData: {
                    callId: call.id,
                    callerId: ids[one.caller],
                    video: false,
                    status: one.status,
                    endReason: one.status === 'missed' ? 'no_answer' : null,
                    durationSeconds: one.answered
                },
                createdAt: new Date(endedAt)
            }
        })
    }
    return dms
}

// ─── Now: the edge cases, through the API ──────────────────────────────────

async function edgeCases(prisma: Db, ids: Ids, ot: ServerOf, nd: ServerOf, cg: ServerOf, password: string) {
    const tokens: Partial<Record<Person, string>> = {}
    const as = async (who: Person) => {
        const email = who in EXTRAS ? `${EXTRAS[who as Extra].username}@${DEMO_DOMAIN}` : emailOf(who as Who)
        tokens[who] ??= await signIn(email, password)
        return tokens[who]!
    }
    const ask = ot.channel('hoi-dap')
    const done: string[] = []

    // A link preview (BullMQ link-previews, D-266) and a reaction on it.
    await say(
        await as('khanh'),
        ot.channel('tai-lieu'),
        'Video giải thích tích phân kép rất dễ hiểu: https://www.youtube.com/watch?v=WUvTyaaNkzM'
    )
    await say(
        await as('binh'),
        ot.channel('tai-lieu'),
        'Lý thuyết đầy đủ ở đây https://vi.wikipedia.org/wiki/T%C3%ADch_ph%C3%A2n_b%E1%BB%99i'
    )
    done.push('xem trước link: YouTube và Wikipedia ở #tai-lieu (cần mạng)')

    // An invite card (Phong's guitar club) and a channel chip.
    const invite = await call<{ code: string }>(await as('phong'), 'POST', `/servers/${cg.id}/invites`, {
        max_age_seconds: 604800,
        max_uses: null
    })
    await say(await as('tuan'), ask, `Ai thích guitar thì vào CLB với mình nhé ${SITE}/invite/${invite.code}`)
    await say(
        await as('lan'),
        nd.channel('hoi-dap'),
        `Tài liệu Giải tích bên nhóm kia ở đây nè ${SITE}/channels/${ot.id}/${ot.channel('tai-lieu')}`
    )
    done.push('thẻ lời mời CLB Guitar ở #hoi-dap, chip kênh ở Nhóm đồ án › #hoi-dap')

    // A mention of An (inbox item) in the project group.
    await say(await as('minh'), nd.channel('hoi-dap'), `<@${ids.an}> chiều mai 3h họp chốt báo cáo nhé`)
    done.push('nhắc tên An ở Nhóm đồ án (hộp thư)')

    // An edit: Chi corrects an answer.
    const wrong = await say(await as('chi'), ask, 'Câu 4 ra 16/3 nhé mọi người')
    await sleep(1_500)
    await call(tokens.chi!, 'PATCH', `/messages/${wrong}`, {
        content: 'Câu 4 ra 32/3 nhé mọi người, lúc nãy mình tính nhầm cận'
    })
    done.push('tin đã sửa của Chi (nhãn "đã sửa")')

    // A deleted message with an answer to it.
    const asked = await say(await as('mai'), ask, 'Ai có file đề thi cuối kỳ 2024 không?')
    await say(await as('dung'), ask, 'Mình có, để tối mình gửi', asked)
    await call(tokens.mai!, 'DELETE', `/messages/${asked}`)
    done.push('trả lời một tin đã xóa (Dũng trả lời Mai)')

    // A pin of Chi's answer from the story.
    const answer = await prisma.message.findFirst({
        where: { channelId: ask, content: { startsWith: 'Đổi sang tọa độ cực' } },
        select: { id: true }
    })
    if (answer) {
        await call(await as('an'), 'PUT', `/channels/${ask}/pins/${answer.id}`)
        done.push('ghim câu trả lời của Chi (tin hệ thống "đã ghim")')
    }

    // A report on Tú's rude message, left open for the moderators; then a timeout for a day.
    const rude = await prisma.message.findFirst({
        where: { channelId: ask, authorId: ids.tu, content: { startsWith: 'Hỏi câu ngu' } },
        select: { id: true }
    })
    await call(await as('giang'), 'POST', '/reports', {
        reason: 'harassment',
        message_id: rude!.id,
        description: 'Nói chuyện xúc phạm người hỏi bài'
    })
    await call(await as('binh'), 'PATCH', `/servers/${ot.id}/members/${ids.tu}`, {
        timeout_seconds: 86400,
        reason: 'Nói chuyện thiếu tôn trọng'
    })
    done.push('báo cáo tin của Tú đang chờ xử lí; Tú bị Bình cấm chat 1 ngày')

    // A report on Việt's spam, then a ban that deletes his last day of messages.
    const spam = await prisma.message.findFirst({
        where: { channelId: ask, authorId: ids.viet, content: { startsWith: 'Link nhận đề' } },
        select: { id: true }
    })
    await call(await as('ha'), 'POST', '/reports', { reason: 'scam', message_id: spam!.id })
    await call(await as('an'), 'PUT', `/servers/${ot.id}/bans/${ids.viet}`, {
        reason: 'Spam link lừa đảo',
        delete_message_days: 1
    })
    await call(tokens.an!, 'PUT', `/me/blocks/${ids.viet}`)
    done.push('Việt bị cấm khỏi Ôn thi GT2 (xóa tin 1 ngày, tin cũ còn), An chặn Việt')

    // A kick, by the admin, and a leave.
    await call(await as('tuan'), 'DELETE', `/servers/${ot.id}/members/${ids.hieu}`, {
        reason: 'Quảng cáo bán khóa học'
    })
    await call(await as('son'), 'DELETE', `/servers/${ot.id}/members/me`)
    done.push('Hiếu bị Tuấn đuổi, Sơn tự rời server (tin cũ của cả hai còn)')

    return { tokens, done }
}

/** Quân asks to delete his account; it is set 15 days back and the sweep runs now. */
async function deleteQuan(prisma: Db, quanId: string, password: string): Promise<boolean> {
    const token = await signIn(`${EXTRAS.quan.username}@${DEMO_DOMAIN}`, password)
    await call(token, 'POST', '/auth/account/delete', { password, language: 'vi' })
    await prisma.user.update({
        where: { id: quanId },
        data: { deletionRequestedAt: new Date(Date.now() - 15 * DAY) }
    })
    const queue = new Queue('maintenance', {
        connection: {
            host: process.env.REDIS_HOST ?? 'localhost',
            port: Number(process.env.REDIS_PORT ?? 6379),
            password: process.env.REDIS_PASSWORD || undefined
        }
    })
    try {
        await queue.add('deleted-accounts-sweep', {}, { removeOnComplete: true, removeOnFail: true })
    } finally {
        await queue.close()
    }
    for (let tries = 0; tries < 30; tries++) {
        const user = await prisma.user.findUnique({ where: { id: quanId }, select: { deletedAt: true } })
        if (user?.deletedAt) return true
        await sleep(1_000)
    }
    return false
}

async function main(): Promise<void> {
    if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed demo data with NODE_ENV=production')
    const password = process.env.DEMO_PASSWORD
    if (!password) throw new Error('Set DEMO_PASSWORD, the password every demo account signs in with')
    const health = await fetch(`${API}/health`).catch(() => null)
    if (!health?.ok) throw new Error(`The API does not answer at ${API}: start it first (pandacode-run.sh)`)

    const { pool, prisma } = db()
    try {
        const now = Date.now()
        const world = await peopleOfTheWorld(prisma)
        const ids: Ids = { ...world, ...(await createExtras(prisma, password, new Date(now))) }
        const ot = await serverNamed(prisma, 'Ôn thi Giải tích 2', ids.an)
        const nd = await serverNamed(prisma, 'Nhóm đồ án Mobile', ids.lan)
        const cg = await serverNamed(prisma, 'CLB Guitar PTIT', ids.phong)

        await joinExtras(prisma, ids, ot, now)
        const written = await writeWeek(prisma, ids, ot, nd, cg, now)
        console.log(`✓ A week of chat: ${written} messages in the three servers`)
        await writeFriends(prisma, ids, now)
        console.log('✓ Friends: An has 11, one request in (Nam), one out (Phong)')

        const { tokens, done } = await edgeCases(prisma, ids, ot, nd, cg, password)
        await writeDms(prisma, ids, { an: tokens.an ?? (await signIn(emailOf('an'), password)) }, now)
        console.log('✓ Direct messages: An with Bình, Chi (two calls), Lan, Quân')
        for (const line of done) console.log(`✓ ${line}`)

        const deleted = await deleteQuan(prisma, ids.quan, password)
        console.log(
            deleted
                ? '✓ Quân deleted his account: his messages and DM show a deleted user'
                : '… Quân asked to delete his account; the sweep has not run yet (every 15 min)'
        )
        console.log(`\nSign in with ${emailOf('an')} (or any ${DEMO_DOMAIN} account) and DEMO_PASSWORD.`)
    } finally {
        await prisma.$disconnect()
        await pool.end()
    }
}

main().catch((error: Error) => {
    console.error(`✗ ${error.message}`)
    process.exit(1)
})
