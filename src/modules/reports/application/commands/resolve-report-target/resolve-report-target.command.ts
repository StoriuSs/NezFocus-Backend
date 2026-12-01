import { ReportAction } from '../../../domain'

/**
 * Handle a reported thing once (REQ-SAFE-01, D-260): ignore it, or delete
 * the message and / or time out, kick or ban its person, with the reason
 * their moderation item says.
 */
export class ResolveReportTargetCommand {
    constructor(
        readonly actorId: string,
        readonly targetId: string,
        readonly actions: ReportAction[],
        readonly reason: string | null
    ) {}
}
