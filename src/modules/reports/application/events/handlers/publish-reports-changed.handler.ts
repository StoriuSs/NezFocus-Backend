import { Inject } from '@nestjs/common'
import { EventsHandler, IEventHandler } from '@nestjs/cqrs'
import { EVENT_PUBLISHER, EventPublisherPort } from '@/modules/realtime'
import { ReportsChangedEvent } from '../reports-changed.event'

/** `report.changed` to each receiver's own room (SRS 5.2, D-260): only the server, nothing of the report. */
@EventsHandler(ReportsChangedEvent)
export class PublishReportsChangedHandler implements IEventHandler<ReportsChangedEvent> {
    constructor(@Inject(EVENT_PUBLISHER) private readonly publisher: EventPublisherPort) {}

    handle({ serverId, userIds }: ReportsChangedEvent): void {
        for (const userId of new Set(userIds)) this.publisher.toUser(userId, 'report.changed', { serverId })
    }
}
