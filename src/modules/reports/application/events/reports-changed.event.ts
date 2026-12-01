/**
 * The reports of a server changed for these people (D-260): a new report,
 * one handled. Realtime tells each `report.changed` with the server; the
 * client reads its list and counts again.
 */
export class ReportsChangedEvent {
    constructor(
        readonly serverId: string,
        readonly userIds: string[]
    ) {}
}
