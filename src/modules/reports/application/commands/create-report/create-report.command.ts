import { ReportAbout, ReportReason } from '../../../domain'

/** Report a message, or a member's profile in a server (REQ-SAFE-01). */
export class CreateReportCommand {
    constructor(
        readonly reporterId: string,
        readonly about: ReportAbout,
        readonly reason: ReportReason,
        readonly description: string | null
    ) {}
}
