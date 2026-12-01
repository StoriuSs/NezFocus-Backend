import { Injectable } from '@nestjs/common'
import { Prisma } from '@/generated/prisma/client'
import { PrismaService } from '@/shared/infrastructure/persistence/database/prisma.service'
import {
    ClaimResult,
    ClosedTarget,
    NewReport,
    NewReportTarget,
    ReportAbout,
    ReportOutcome,
    ReportRepositoryPort,
    ReportTargetRecord,
    ReportViewer,
    Resolution,
    ResolvedVia,
    decideReport,
    statusOf
} from '../../domain'
import { resolutionData, seenBy, snapshotData, TARGET, toTargetRecord } from './report.selections'

/** The client a Prisma transaction callback is given. */
type Tx = Parameters<Parameters<PrismaService['$transaction']>[0]>[0]

/**
 * The lock a server's report writes take turns on (D-113, D-264): one open
 * target per thing, and whether a new one is the first a receiver sees.
 * Scoped to the transaction.
 */
const serverLock = (serverId: string) => `reports:${serverId}`

async function lockServer(tx: Tx, serverId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${serverLock(serverId)}, 0))`
}

/** Takes the locks of these servers, in one order: closing messages' reports may span more than one. */
async function lockServers(tx: Tx, serverIds: string[]): Promise<void> {
    for (const serverId of [...new Set(serverIds)].sort()) await lockServer(tx, serverId)
}

/** The thing a target is about. */
const aboutOf = (row: { kind: 'message' | 'profile'; messageId: string | null; serverId: string; userId: string }) =>
    (row.kind === 'message'
        ? { kind: 'message', messageId: row.messageId! }
        : { kind: 'profile', serverId: row.serverId, userId: row.userId }) as ReportAbout

/** The open target of a thing, as the partial unique indexes name it. */
const openOf = (about: ReportAbout): Prisma.ReportTargetWhereInput =>
    about.kind === 'message'
        ? { status: 'open', kind: 'message', messageId: about.messageId }
        : { status: 'open', kind: 'profile', serverId: about.serverId, userId: about.userId }

/** ReportRepositoryPort over Prisma (prisma/models/reports.prisma). */
@Injectable()
export class PrismaReportRepository implements ReportRepositoryPort {
    constructor(private readonly prisma: PrismaService) {}

    async openTargetOf(about: ReportAbout): Promise<{ id: string; reporterIds: string[] } | null> {
        const row = await this.prisma.reportTarget.findFirst({
            where: openOf(about),
            select: { id: true, reports: { select: { reporterId: true } } }
        })
        return row && { id: row.id, reporterIds: row.reports.map((report) => report.reporterId) }
    }

    async report(
        serverId: string,
        about: ReportAbout,
        target: NewReportTarget | null,
        report: NewReport,
        receivers: ReportViewer[]
    ): Promise<ReportOutcome> {
        return this.prisma.$transaction(async (tx) => {
            await lockServer(tx, serverId)
            const open = await tx.reportTarget.findFirst({
                where: openOf(about),
                select: { id: true, reports: { select: { reporterId: true } } }
            })
            const reporterIds = open?.reports.map((one) => one.reporterId) ?? []
            const decision = decideReport(open && { reporterIds }, report.reporterId, target !== null)
            if (decision === 'duplicate') return { kind: 'duplicate', targetId: open!.id }
            if (decision === 'add') {
                await tx.report.create({ data: { targetId: open!.id, ...report } })
                return { kind: 'added', targetId: open!.id }
            }
            if (decision === 'copy_first' || !target) return { kind: 'gone' }

            // Before it is written: who saw no open target of the server until now (D-113).
            const counts = await Promise.all(
                receivers.map((viewer) =>
                    tx.reportTarget.count({ where: { ...seenBy(serverId, viewer), status: 'open' } })
                )
            )
            const firstFor = receivers.filter((_, index) => counts[index] === 0).map((viewer) => viewer.userId)
            await tx.reportTarget.create({
                data: {
                    id: target.id,
                    serverId: target.serverId,
                    kind: target.kind,
                    userId: target.userId,
                    channelId: target.channelId,
                    messageId: target.messageId,
                    snapshot: snapshotData(target.snapshot),
                    reports: { create: report },
                    files: { create: target.fileKeys.map((key) => ({ key })) }
                }
            })
            return { kind: 'opened', targetId: target.id, firstFor }
        })
    }

    async findTarget(id: string): Promise<ReportTargetRecord | null> {
        const row = await this.prisma.reportTarget.findUnique({ where: { id }, select: TARGET })
        return row && toTargetRecord(row)
    }

    async openPage(
        serverId: string,
        viewer: ReportViewer,
        afterId: string | null,
        limit: number
    ): Promise<{ items: ReportTargetRecord[]; more: boolean }> {
        const after = afterId
            ? await this.prisma.reportTarget.findUnique({ where: { id: afterId }, select: { createdAt: true } })
            : null
        // ReportTarget_serverId_status_createdAt_idx: oldest first report first, then by id.
        const rows = await this.prisma.reportTarget.findMany({
            where: {
                AND: [
                    seenBy(serverId, viewer),
                    { status: 'open' },
                    after
                        ? {
                              OR: [
                                  { createdAt: { gt: after.createdAt } },
                                  { createdAt: after.createdAt, id: { gt: afterId! } }
                              ]
                          }
                        : {}
                ]
            },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            take: limit + 1,
            select: TARGET
        })
        return { items: rows.slice(0, limit).map(toTargetRecord), more: rows.length > limit }
    }

    async closedPage(
        serverId: string,
        viewer: ReportViewer,
        page: number,
        limit: number
    ): Promise<{ items: ReportTargetRecord[]; total: number }> {
        const where: Prisma.ReportTargetWhereInput = {
            AND: [seenBy(serverId, viewer), { status: { in: ['dismissed', 'actioned'] } }]
        }
        // ReportTarget_serverId_status_resolvedAt_idx: the last closed first.
        const [rows, total] = await Promise.all([
            this.prisma.reportTarget.findMany({
                where,
                orderBy: [{ resolvedAt: 'desc' }, { id: 'desc' }],
                skip: (page - 1) * limit,
                take: limit,
                select: TARGET
            }),
            this.prisma.reportTarget.count({ where })
        ])
        return { items: rows.map(toTargetRecord), total }
    }

    async serversWithOpen(serverIds: string[]): Promise<string[]> {
        if (serverIds.length === 0) return []
        const rows = await this.prisma.reportTarget.findMany({
            where: { serverId: { in: serverIds }, status: 'open' },
            distinct: ['serverId'],
            select: { serverId: true }
        })
        return rows.map((row) => row.serverId)
    }

    countOpen(serverId: string, viewer: ReportViewer): Promise<number> {
        return this.prisma.reportTarget.count({ where: { AND: [seenBy(serverId, viewer), { status: 'open' }] } })
    }

    async claim(id: string, by: string, resolution: Resolution, at: Date): Promise<ClaimResult> {
        const found = await this.prisma.reportTarget.findUnique({ where: { id }, select: { serverId: true } })
        if (!found) return { kind: 'missing' }
        return this.prisma.$transaction(async (tx) => {
            // The server's lock: a report joining it waits, and is then in the reports read below.
            await lockServer(tx, found.serverId)
            const { count } = await tx.reportTarget.updateMany({
                where: { id, status: 'open' },
                data: {
                    status: statusOf(resolution.actions),
                    resolvedById: by,
                    resolvedAt: at,
                    resolution: resolutionData(resolution)
                }
            })
            const row = await tx.reportTarget.findUnique({ where: { id }, select: TARGET })
            if (!row) return { kind: 'missing' }
            return { kind: count === 1 ? 'claimed' : 'closed', target: toTargetRecord(row) }
        })
    }

    async release(id: string, by: string): Promise<void> {
        const found = await this.prisma.reportTarget.findUnique({ where: { id }, select: { serverId: true } })
        if (!found) return
        await this.prisma.$transaction(async (tx) => {
            await lockServer(tx, found.serverId)
            const claimed = await tx.reportTarget.findFirst({
                where: { id, resolvedById: by, status: { not: 'open' } },
                select: { kind: true, messageId: true, serverId: true, userId: true, createdAt: true }
            })
            if (!claimed) return
            // A new report opened another target of the thing meanwhile (D-264): this one's
            // reports join it, those of people already there go, and this one goes.
            const other = await tx.reportTarget.findFirst({
                where: openOf(aboutOf(claimed)),
                select: { id: true, createdAt: true, reports: { select: { reporterId: true } } }
            })
            if (!other) {
                await tx.reportTarget.update({
                    where: { id },
                    data: { status: 'open', resolvedById: null, resolvedAt: null, resolution: Prisma.DbNull }
                })
                return
            }
            await tx.report.updateMany({
                where: { targetId: id, reporterId: { notIn: other.reports.map((one) => one.reporterId) } },
                data: { targetId: other.id }
            })
            // Its first report is the older one's: the queue keeps its place.
            if (claimed.createdAt < other.createdAt) {
                await tx.reportTarget.update({ where: { id: other.id }, data: { createdAt: claimed.createdAt } })
            }
            // Its copied files are let go to the clean-up (ReportFile.targetId set to null).
            await tx.reportTarget.delete({ where: { id } })
        })
    }

    async settle(id: string, resolution: Resolution): Promise<void> {
        await this.prisma.reportTarget.update({
            where: { id },
            data: { status: statusOf(resolution.actions), resolution: resolutionData(resolution) }
        })
    }

    async closeOfMessages(
        messageIds: string[],
        by: string | null,
        via: ResolvedVia,
        at: Date
    ): Promise<ClosedTarget[]> {
        if (messageIds.length === 0) return []
        // ReportTarget_messageId_idx.
        const open = await this.prisma.reportTarget.findMany({
            where: {
                kind: 'message',
                status: 'open',
                messageId: { in: messageIds },
                ...(by && { userId: { not: by } })
            },
            select: { id: true, serverId: true }
        })
        if (open.length === 0) return []
        return this.prisma.$transaction(async (tx) => {
            // The servers' locks: a report joining one of these waits, then opens a new target.
            await lockServers(
                tx,
                open.map((row) => row.serverId)
            )
            const closedIds: string[] = []
            for (const { id } of open) {
                // Each only if still open: a claim on the Reports page wins.
                const { count } = await tx.reportTarget.updateMany({
                    where: { id, status: 'open' },
                    data: {
                        status: 'actioned',
                        resolvedById: by,
                        resolvedAt: at,
                        resolution: resolutionData({ via, actions: [{ type: 'delete_message' }] })
                    }
                })
                if (count === 1) closedIds.push(id)
            }
            // Read after, under the locks: every report they hold now.
            const rows = await tx.reportTarget.findMany({ where: { id: { in: closedIds } }, select: TARGET })
            return rows.map(toTargetRecord).map((target) => ({
                id: target.id,
                serverId: target.serverId,
                kind: target.kind,
                userId: target.userId,
                channelId: target.channelId,
                snapshot: target.snapshot,
                reporterIds: target.reports.map((report) => report.reporterId)
            }))
        })
    }

    async orphanFiles(limit: number): Promise<string[]> {
        // ReportFile_targetId_idx: those its target left.
        const rows = await this.prisma.reportFile.findMany({
            where: { targetId: null },
            take: limit,
            select: { key: true }
        })
        return rows.map((row) => row.key)
    }

    async forgetFiles(keys: string[]): Promise<void> {
        if (keys.length === 0) return
        await this.prisma.reportFile.deleteMany({ where: { key: { in: keys } } })
    }
}
