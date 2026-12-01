import { randomUUID } from 'node:crypto'
import { Inject, Logger } from '@nestjs/common'
import { CommandHandler, EventBus, ICommandHandler } from '@nestjs/cqrs'
import { LimitsUnavailableError } from '@/shared/domain'
import { RateLimitRule, RateLimitState } from '@/shared/types/rate-limit.type'
import { REPORTED_MESSAGES, ReportedMessagesPort } from '@/modules/messaging'
import { NOTIFIER, NotifierPort } from '@/modules/notifications'
import { PERMISSION_CHECKER, PermissionCheckerPort } from '@/modules/permissions'
import { CHANNEL_DIRECTORY, ChannelDirectoryPort, MEMBERSHIP, MembershipPort } from '@/modules/servers'
import { USER_DIRECTORY, UserDirectoryPort } from '@/modules/users'
import {
    REPORTS_PER_DAY,
    FALLBACK_TIME_ZONE,
    nextReportDay,
    REPORT_REPOSITORY,
    reportDayOf,
    reportDescription,
    ReportLimitError,
    ReportNoRecipientError,
    ReportRepositoryPort,
    ReportSnapshot,
    SnapshotPerson
} from '../../../domain'
import { ReportsChangedEvent } from '../../events/reports-changed.event'
import { REPORT_FILES, REPORT_LIMIT, ReportFilesPort, ReportLimitPort } from '../../ports'
import { receiversOf } from '../../services/report-access'
import { ReportedThing, reportedThing } from '../../services/reported-thing'
import { CreateReportCommand } from './create-report.command'

/**
 * At most 20 reports a day of the reporter's own time zone. The subject is
 * `<userId>:<YYYY-MM-DD>` of that day, so a new day starts a new count at
 * their midnight; the window only has to outlive the longest day (25
 * hours). A report of something one reported already while open is not
 * counted (taken back). Counted here (docs/adding-a-module.md › Limits: a single one sits with its step).
 */
export const REPORTS_PER_PERSON_DAY: RateLimitRule = {
    name: 'reports',
    limit: REPORTS_PER_DAY,
    windowMs: 25 * 60 * 60 * 1000
}

/** The count, or none while the limits cannot be read: a report goes through then, as a message does. */
async function unlessDown(call: () => Promise<RateLimitState>): Promise<RateLimitState | undefined> {
    try {
        return await call()
    } catch (error) {
        if (error instanceof LimitsUnavailableError) return undefined
        throw error
    }
}

/** The copy of a thing and the keys of the files copied for it (D-259, D-264). */
interface Copied {
    snapshot: ReportSnapshot
    keys: string[]
}

/**
 * A report (REQ-SAFE-01, D-112, D-113):
 * - the reason and description checked, the thing found as the reporter may
 *   see it (reported-thing.ts);
 * - refused with REPORT_NO_RECIPIENT when no one would see it (D-113);
 * - nothing new for something one reported already while open: answered
 *   the same, not counted (R9);
 * - else counted against the day's 20, and added to the thing's open target
 *   or a new one opened with a copy of the thing, its files and pictures
 *   copied under `reports/<target id>/` the first time (D-259, D-264).
 * Once written: a `reports_pending` item for each receiver who saw no open
 * target before (D-113), and `report.changed` to every receiver.
 */
@CommandHandler(CreateReportCommand)
export class CreateReportHandler implements ICommandHandler<CreateReportCommand> {
    private readonly logger = new Logger(CreateReportHandler.name)

    constructor(
        @Inject(REPORT_REPOSITORY) private readonly reports: ReportRepositoryPort,
        @Inject(PERMISSION_CHECKER) private readonly checker: PermissionCheckerPort,
        @Inject(MEMBERSHIP) private readonly membership: MembershipPort,
        @Inject(CHANNEL_DIRECTORY) private readonly channels: ChannelDirectoryPort,
        @Inject(REPORTED_MESSAGES) private readonly messages: ReportedMessagesPort,
        @Inject(USER_DIRECTORY) private readonly users: UserDirectoryPort,
        @Inject(REPORT_LIMIT) private readonly limit: ReportLimitPort,
        @Inject(REPORT_FILES) private readonly files: ReportFilesPort,
        @Inject(NOTIFIER) private readonly notifier: NotifierPort,
        private readonly events: EventBus
    ) {}

    async execute({ reporterId, about, reason, description }: CreateReportCommand): Promise<void> {
        const now = new Date()
        const kept = reportDescription(about.kind, reason, description)
        const thing = await reportedThing(
            { checker: this.checker, channels: this.channels, messages: this.messages, users: this.users },
            reporterId,
            about,
            now
        )
        const receivers = await receiversOf(
            { checker: this.checker, membership: this.membership },
            thing.serverId,
            thing.server,
            thing.place,
            now
        )
        if (receivers.length === 0) throw new ReportNoRecipientError()

        const open = await this.reports.openTargetOf(about)
        if (open?.reporterIds.includes(reporterId)) return

        const zone = (await this.users.timeZoneOf(reporterId)) ?? FALLBACK_TIME_ZONE
        const subject = `${reporterId}:${reportDayOf(now, zone)}`
        const counted = await unlessDown(() => this.limit.hit(REPORTS_PER_PERSON_DAY, subject))
        if (counted?.limited) {
            await this.limit.release(REPORTS_PER_PERSON_DAY, subject)
            throw new ReportLimitError(
                Math.max(1, Math.ceil((nextReportDay(now, zone).getTime() - now.getTime()) / 1000))
            )
        }

        const report = { reporterId, reason, description: kept }
        let copied: Copied | null = null
        let outcome
        try {
            // No copy while the thing has an open target: the report joins it. If that
            // target closed meanwhile, the thing is copied after all, once.
            outcome = open ? await this.reports.report(thing.serverId, about, null, report, receivers) : null
            if (!outcome || outcome.kind === 'gone') {
                const targetId = randomUUID()
                copied = await this.copyOf(thing, targetId)
                outcome = await this.reports.report(
                    thing.serverId,
                    about,
                    {
                        id: targetId,
                        serverId: thing.serverId,
                        kind: thing.kind,
                        userId: thing.place.userId,
                        channelId: thing.place.channelId,
                        messageId: thing.kind === 'message' ? thing.message.id : null,
                        snapshot: copied.snapshot,
                        fileKeys: copied.keys
                    },
                    report,
                    receivers
                )
            }
        } catch (error) {
            await this.forget(copied)
            await this.limit.release(REPORTS_PER_PERSON_DAY, subject)
            throw error
        }
        if (outcome.kind !== 'opened') await this.forget(copied)
        if (outcome.kind === 'duplicate' || outcome.kind === 'gone') {
            // Reported already while open (R9): nothing new, not counted.
            await this.limit.release(REPORTS_PER_PERSON_DAY, subject)
            return
        }
        if (outcome.kind === 'opened' && outcome.firstFor.length > 0) {
            await this.tellPending(thing.serverId, outcome.firstFor)
        }
        this.events.publish(
            new ReportsChangedEvent(
                thing.serverId,
                receivers.map((receiver) => receiver.userId)
            )
        )
    }

    /** A `reports_pending` item for each receiver who saw none before (D-113); a failure is logged, the report stands. */
    private async tellPending(serverId: string, userIds: string[]): Promise<void> {
        try {
            const names = await this.channels.namesOf([serverId], [])
            await this.notifier.reportsPending({ serverId, serverName: names.servers.get(serverId) ?? '' }, userIds)
        } catch (error) {
            this.logger.error(`No reports_pending items for server ${serverId}: ${String(error)}`)
        }
    }

    /**
     * The copy of the thing (REQ-SAFE-01): a message's text, the people it
     * names, its files and its author; a profile's name, username, picture
     * and bio; its files and pictures copied under `reports/<target id>/`,
     * a file gone meanwhile left out.
     */
    private async copyOf(thing: ReportedThing, targetId: string): Promise<Copied> {
        const keys: string[] = []
        const place = (from: string | null, name: string): Promise<string | null> => {
            if (!from) return Promise.resolve(null)
            const to = `reports/${targetId}/${name}`
            return this.files.copy(from, to).then((done) => {
                if (!done) return null
                keys.push(to)
                return to
            })
        }
        const personOf = async (
            id: string,
            shown: { username: string | null; displayName: string | null },
            avatarKey: string | null
        ): Promise<SnapshotPerson> => ({
            id,
            username: shown.username,
            displayName: shown.displayName,
            avatarKey: await place(avatarKey, 'avatar'),
            avatarSourceKey: avatarKey
        })

        if (thing.kind === 'profile') {
            const { person } = thing
            return {
                snapshot: {
                    kind: 'profile',
                    person: await personOf(person.id, person, person.avatarUrl),
                    bio: person.bio
                },
                keys
            }
        }
        const { message } = thing
        const author = message.author!
        const files = await Promise.all(
            message.files.map(async (file) => {
                const storageKey = await place(file.storageKey, file.id)
                if (!storageKey) return null
                return {
                    ...file,
                    storageKey,
                    thumbnailKey: await place(file.thumbnailKey, `${file.id}-thumb`)
                }
            })
        )
        return {
            snapshot: {
                kind: 'message',
                author: await personOf(author.id, author, author.avatarKey),
                content: message.content,
                mentionUsers: message.mentionUsers.map(({ id, username, displayName }) => ({
                    id,
                    username,
                    displayName
                })),
                files: files.filter((file) => file !== null),
                createdAt: message.createdAt,
                editedAt: message.editedAt
            },
            keys
        }
    }

    /** Deletes copies no target took: the thing had an open target after all, or the write failed. */
    private async forget(copied: Copied | null): Promise<void> {
        if (!copied) return
        await Promise.all(copied.keys.map((key) => this.files.delete(key).catch(() => undefined)))
    }
}
