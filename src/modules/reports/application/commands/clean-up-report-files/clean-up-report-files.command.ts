/** Delete the copied files whose target is gone with its server (D-264); run daily by src/maintenance. */
export class CleanUpReportFilesCommand {
    constructor(readonly now: Date) {}
}
