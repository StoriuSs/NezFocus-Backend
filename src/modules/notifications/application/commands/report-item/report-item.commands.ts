import { ReportItemDraft } from '../../../domain'

/*
 * The items of reports (D-112, D-113): written for the people the reports
 * module names after its own write, through NOTIFIER.
 */

/** Give these people a report item: reports waiting in a server, or one's report reviewed. */
export class AddReportItemsCommand {
    constructor(
        readonly draft: ReportItemDraft,
        readonly userIds: string[]
    ) {}
}
