import { Inject, Logger } from '@nestjs/common'
import { EventsHandler, IEventHandler } from '@nestjs/cqrs'
import { AccountDeletedEvent } from '@/modules/users'
import { FOCUS_SESSION_REPOSITORY, FocusSessionRepositoryPort } from '../../../domain'

/**
 * An account's 14 days are over (REQ-AUTH-09): its study time goes, its days,
 * streak and history of sessions (D-105). Kept while it waited, so restoring
 * it found the streak whole. Nobody is told: only its owner ever saw them,
 * and the owner is gone. A failure is logged; the rows then stay, as before
 * this handler, read by nobody.
 */
@EventsHandler(AccountDeletedEvent)
export class ForgetDeletedAccountHandler implements IEventHandler<AccountDeletedEvent> {
    private readonly logger = new Logger(ForgetDeletedAccountHandler.name)

    constructor(@Inject(FOCUS_SESSION_REPOSITORY) private readonly sessions: FocusSessionRepositoryPort) {}

    async handle({ userId }: AccountDeletedEvent): Promise<void> {
        try {
            await this.sessions.forgetAccount(userId)
        } catch (error) {
            this.logger.error(`Could not forget the study time of deleted account ${userId}`, error)
        }
    }
}
