/** How many reported things wait for `userId` in each server where they receive reports (D-260). */
export class GetReportCountsQuery {
    constructor(readonly userId: string) {}
}
