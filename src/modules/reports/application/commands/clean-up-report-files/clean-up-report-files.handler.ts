import { Inject, Logger } from '@nestjs/common'
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import { REPORT_REPOSITORY, ReportRepositoryPort } from '../../../domain'
import { REPORT_FILES, ReportFilesPort } from '../../ports'
import { CleanUpReportFilesCommand } from './clean-up-report-files.command'

/** How many files one run deletes at most: a server of many reports is spread over days. */
const BATCH = 500

/**
 * The files of targets removed with their server (D-264): deleted from
 * storage, then forgotten. A file that fails stays for the next run.
 */
@CommandHandler(CleanUpReportFilesCommand)
export class CleanUpReportFilesHandler implements ICommandHandler<CleanUpReportFilesCommand> {
    private readonly logger = new Logger(CleanUpReportFilesHandler.name)

    constructor(
        @Inject(REPORT_REPOSITORY) private readonly reports: ReportRepositoryPort,
        @Inject(REPORT_FILES) private readonly files: ReportFilesPort
    ) {}

    async execute(_command: CleanUpReportFilesCommand): Promise<number> {
        const keys = await this.reports.orphanFiles(BATCH)
        const deleted: string[] = []
        for (const key of keys) {
            try {
                await this.files.delete(key)
                deleted.push(key)
            } catch (error) {
                this.logger.error(`Report file ${key} not deleted: ${String(error)}`)
            }
        }
        await this.reports.forgetFiles(deleted)
        return deleted.length
    }
}
