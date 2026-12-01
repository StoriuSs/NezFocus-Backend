import { Module } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { MessagingModule } from '@/modules/messaging/messaging.module'
import { PermissionsModule } from '@/modules/permissions/permissions.module'
import { RealtimeModule } from '@/modules/realtime/realtime.module'
import { ServersModule } from '@/modules/servers/servers.module'
import { UsersModule } from '@/modules/users/users.module'
import { RateLimiter } from '@/shared/infrastructure/rate-limit/rate-limiter'
import { UploadModule } from '@/shared/infrastructure/storage/upload.module'
import { REPORT_REPOSITORY } from './domain'
import {
    CleanUpReportFilesHandler,
    CloseReportsOfBannedMessagesHandler,
    CloseReportsOfDeletedMessageHandler,
    CloseReportsOfDeletedMessagesHandler,
    CreateReportHandler,
    GetReportCountsHandler,
    GetReportRecipientsHandler,
    ListReportTargetsHandler,
    PublishReportsChangedHandler,
    REPORT_FILES,
    REPORT_LIMIT,
    ResolveReportTargetHandler
} from './application'
import { PrismaReportRepository, ReportFiles } from './infrastructure'
import { ReportsController, ReportTargetsController } from './presentation'

/**
 * Reports (REQ-SAFE-01, D-112 → D-114, D-259, D-264): reporting a message or
 * a profile, the Reports page, and closing a report when a moderator
 * deletes its message elsewhere. Reads messaging's REPORTED_MESSAGES and
 * hears its two deletion events; sends servers' moderation commands and
 * messaging's DeleteMessageCommand over the bus; puts items in inboxes
 * through NOTIFIER (global). RateLimiter comes from the global CacheModule.
 */
@Module({
    imports: [CqrsModule, MessagingModule, PermissionsModule, RealtimeModule, ServersModule, UploadModule, UsersModule],
    controllers: [ReportsController, ReportTargetsController],
    providers: [
        { provide: REPORT_REPOSITORY, useClass: PrismaReportRepository },
        { provide: REPORT_FILES, useClass: ReportFiles },
        { provide: REPORT_LIMIT, useExisting: RateLimiter },
        CreateReportHandler,
        ResolveReportTargetHandler,
        CloseReportsOfDeletedMessagesHandler,
        CleanUpReportFilesHandler,
        GetReportRecipientsHandler,
        ListReportTargetsHandler,
        GetReportCountsHandler,
        PublishReportsChangedHandler,
        CloseReportsOfDeletedMessageHandler,
        CloseReportsOfBannedMessagesHandler
    ]
})
export class ReportsModule {}
