import { Inject, Logger } from '@nestjs/common'
import { CommandBus, CommandHandler, EventBus, ICommandHandler } from '@nestjs/cqrs'
import { DeleteMessageCommand } from '@/modules/messaging'
import { NOTIFIER, NotifierPort } from '@/modules/notifications'
import { PERMISSION_CHECKER, PermissionCheckerPort } from '@/modules/permissions'
import {
    BanMemberCommand,
    CHANNEL_DIRECTORY,
    ChannelDirectoryPort,
    KickMemberCommand,
    MEMBERSHIP,
    MembershipPort,
    TimeoutMemberCommand
} from '@/modules/servers'
import { DomainError } from '@/shared/domain'
import {
    isPersonAction,
    PersonAction,
    planResolution,
    REPORT_REPOSITORY,
    ReportAction,
    ReportAlreadyResolvedError,
    ReportForbiddenError,
    ReportRepositoryPort,
    ReportTargetNotFoundError,
    ReportTargetRecord,
    sees,
    statusOf
} from '../../../domain'
import { handlesReports, viewerOf } from '../../services/report-access'
import { tellReviewed } from '../../services/tell-reviewed'
import { ResolveReportTargetCommand } from './resolve-report-target.command'

/** What a handling did: closed as dismissed or actioned, and with what. */
export interface ResolvedOutcome {
    status: 'dismissed' | 'actioned'
    actions: ReportAction[]
}

/** The answer to the second moderator (REPORT-EDGE `resolved-during-dialog`): who, when, what. */
const resolvedFirst = (target: ReportTargetRecord) =>
    new ReportAlreadyResolvedError({
        resolvedById: target.resolvedById,
        resolvedAt: (target.resolvedAt ?? new Date()).toISOString(),
        via: target.resolution?.via ?? 'report',
        actions: target.resolution?.actions ?? []
    })

/**
 * One handling of a target (REQ-SAFE-01, D-112, D-260, D-264):
 * - only by someone who sees it and holds MANAGE_MESSAGES now (not timed
 *   out); the actions checked (planResolution);
 * - the target claimed first, so a second moderator gets
 *   REPORT_ALREADY_RESOLVED, with who and what;
 * - what is done to the person runs first, through servers' own command,
 *   whose rules (permission, rank, lengths) stand: refused, the target is
 *   open again and the refusal answered;
 * - the message deleted next through messaging's command, as a moderator
 *   would in the channel (one its author deleted meanwhile is gone as
 *   asked; one refused after the person was dealt with is left out);
 * - then every reporter still in the server hears it was reviewed, and the
 *   receivers `report.changed`.
 */
@CommandHandler(ResolveReportTargetCommand)
export class ResolveReportTargetHandler implements ICommandHandler<ResolveReportTargetCommand> {
    private readonly logger = new Logger(ResolveReportTargetHandler.name)

    constructor(
        @Inject(REPORT_REPOSITORY) private readonly reports: ReportRepositoryPort,
        @Inject(PERMISSION_CHECKER) private readonly checker: PermissionCheckerPort,
        @Inject(MEMBERSHIP) private readonly membership: MembershipPort,
        @Inject(CHANNEL_DIRECTORY) private readonly channels: ChannelDirectoryPort,
        @Inject(NOTIFIER) private readonly notifier: NotifierPort,
        private readonly commandBus: CommandBus,
        private readonly events: EventBus
    ) {}

    async execute({ actorId, targetId, actions, reason }: ResolveReportTargetCommand): Promise<ResolvedOutcome> {
        const now = new Date()
        const target = await this.reports.findTarget(targetId)
        const access = target ? await this.checker.access(target.serverId, actorId) : null
        const viewer = access ? viewerOf(access, now) : null
        if (!target || !access || !viewer || !sees(viewer, target)) {
            throw new ReportTargetNotFoundError(`target ${targetId}`)
        }
        if (!handlesReports(access, now)) throw new ReportForbiddenError()
        const planned = planResolution(target.kind, actions)
        if (target.status !== 'open') throw resolvedFirst(target)

        const claim = await this.reports.claim(target.id, actorId, { via: 'report', actions: planned }, now)
        if (claim.kind === 'missing') throw new ReportTargetNotFoundError(`target ${targetId}`)
        if (claim.kind === 'closed') throw resolvedFirst(claim.target)

        const person = planned.find(isPersonAction)
        if (person) {
            try {
                await this.commandBus.execute(this.personCommand(person, actorId, target, reason))
            } catch (error) {
                await this.reports.release(target.id, actorId)
                throw error
            }
        }
        let done = planned
        if (target.messageId && planned.some((action) => action.type === 'delete_message')) {
            try {
                await this.commandBus.execute(new DeleteMessageCommand(actorId, target.messageId))
            } catch (error) {
                // Deleted meanwhile, by its author: gone, as asked.
                const gone = error instanceof DomainError && error.kind === 'not_found'
                if (!gone) {
                    if (!person) {
                        await this.reports.release(target.id, actorId)
                        throw error
                    }
                    // Refused after the person was dealt with: that stands, the deletion is left out.
                    this.logger.error(`Reported message ${target.messageId} not deleted: ${String(error)}`)
                    done = planned.filter((action) => action.type !== 'delete_message')
                    await this.reports.settle(target.id, { via: 'report', actions: done })
                }
            }
        }

        await tellReviewed(
            {
                checker: this.checker,
                membership: this.membership,
                channels: this.channels,
                notifier: this.notifier,
                events: this.events
            },
            // Its reports as the claim read them, under the server's lock: one that came meanwhile too.
            { ...claim.target, reporterIds: claim.target.reports.map((report) => report.reporterId) },
            actorId,
            [actorId]
        )
        return { status: statusOf(done), actions: done }
    }

    private personCommand(action: PersonAction, actorId: string, target: ReportTargetRecord, reason: string | null) {
        switch (action.type) {
            case 'timeout':
                return new TimeoutMemberCommand(actorId, target.serverId, target.userId, action.seconds, reason)
            case 'kick':
                return new KickMemberCommand(actorId, target.serverId, target.userId, reason)
            case 'ban':
                return new BanMemberCommand(actorId, target.serverId, target.userId, reason, action.deleteMessageDays)
        }
    }
}
