import { ReportAbout } from '../../../domain'

/** Whether anyone would receive `reporterId`'s report of this (D-113): asked as the dialog opens. */
export class GetReportRecipientsQuery {
    constructor(
        readonly reporterId: string,
        readonly about: ReportAbout
    ) {}
}
