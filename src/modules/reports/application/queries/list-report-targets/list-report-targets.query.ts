/** Page size of the open queue (R22, D-260): it scrolls, 20 more at a time. */
export const OPEN_PAGE_SIZE = 20

/**
 * A server's reports as `viewerId` sees them (REQ-SAFE-01): the open queue
 * after a target id, or the closed ones by page number (C-40).
 */
export class ListReportTargetsQuery {
    constructor(
        readonly viewerId: string,
        readonly serverId: string,
        readonly list: { status: 'open'; afterId: string | null } | { status: 'resolved'; page: number; limit: number }
    ) {}
}
