import { ApiProperty } from '@nestjs/swagger'
import { Expose, Type } from 'class-transformer'
import { IsDate, IsIn, IsOptional, IsString, ValidateNested } from 'class-validator'
import { MentionReason, NotificationType } from '../../../domain'
import { NotificationActorResponseDto } from './notification-actor.response.dto'
import { NotificationCallResponseDto } from './notification-call.response.dto'
import { NotificationMessageResponseDto } from './notification-message.response.dto'
import { NotificationReportResponseDto } from './notification-report.response.dto'
import { NotificationServerResponseDto } from './notification-server.response.dto'
import { NotificationTaskResponseDto } from './notification-task.response.dto'

const TYPES: NotificationType[] = [
    'mention',
    'reply',
    'task_assigned',
    'task_reminder',
    'task_unassigned',
    'owner_transferred',
    'moderation',
    'friend_request',
    'friend_accepted',
    'missed_call',
    'reports_pending',
    'report_reviewed'
]
const REASONS: MentionReason[] = ['user', 'role', 'everyone', 'here']

/**
 * One inbox item (spec 06, C-29). A mention or reply: the message's place,
 * its author as `actor`, why it is about the reader (`reason`, `role_id` for
 * a role) and the message as it is now. A task item: the task's id, who
 * acted (`actor`, none on a reminder) and the task as it was then (`task`,
 * D-98). A server handed over: the old owner as `actor` and `server`; a
 * moderation item: `server` with what was done, never who (REQ-ROLE-04).
 * A friend request: who asked as `actor` and their `note`, if any; a request
 * accepted: who accepted as `actor` (D-111). A missed call: the caller as
 * `actor`, the call's message in the DM, and `call` (video or not, D-255 3).
 * These belong to no server (D-242). A report item (D-112, D-113, D-264):
 * `server` with its name; a reviewed one also `report`, and the channel of
 * a reported message. The client names the channel and server of other items from its
 * list of servers.
 */
export class NotificationResponseDto {
    @Expose()
    @IsString()
    id: string

    @Expose()
    @ApiProperty({ enum: TYPES })
    @IsIn(TYPES)
    type: NotificationType

    @Expose()
    @IsOptional()
    @IsString()
    serverId: string | null

    @Expose()
    @IsOptional()
    @IsString()
    channelId: string | null

    @Expose()
    @IsOptional()
    @IsString()
    messageId: string | null

    @Expose()
    @IsOptional()
    @IsString()
    taskId: string | null

    @Expose()
    @ApiProperty({ type: NotificationActorResponseDto, nullable: true })
    @IsOptional()
    @ValidateNested()
    @Type(() => NotificationActorResponseDto)
    actor: NotificationActorResponseDto | null

    /** A mention: by name, a role, @everyone or @here; null for a reply. */
    @Expose()
    @ApiProperty({ enum: REASONS, nullable: true })
    @IsOptional()
    @IsIn(REASONS)
    reason: MentionReason | null

    @Expose()
    @IsOptional()
    @IsString()
    roleId: string | null

    @Expose()
    @ApiProperty({ type: NotificationMessageResponseDto, nullable: true })
    @IsOptional()
    @ValidateNested()
    @Type(() => NotificationMessageResponseDto)
    message: NotificationMessageResponseDto | null

    @Expose()
    @ApiProperty({ type: NotificationTaskResponseDto, nullable: true })
    @IsOptional()
    @ValidateNested()
    @Type(() => NotificationTaskResponseDto)
    task: NotificationTaskResponseDto | null

    @Expose()
    @ApiProperty({ type: NotificationServerResponseDto, nullable: true })
    @IsOptional()
    @ValidateNested()
    @Type(() => NotificationServerResponseDto)
    server: NotificationServerResponseDto | null

    /** A friend request's note, at most 150 characters; null for every other item (REQ-SOCIAL-01). */
    @Expose()
    @IsOptional()
    @IsString()
    note: string | null

    /** A missed call: whether it was video; null for every other item (D-255 3). */
    @Expose()
    @ApiProperty({ type: NotificationCallResponseDto, nullable: true })
    @IsOptional()
    @ValidateNested()
    @Type(() => NotificationCallResponseDto)
    call: NotificationCallResponseDto | null

    /** A report reviewed: what was reported and whose; null for every other item (D-264). */
    @Expose()
    @ApiProperty({ type: NotificationReportResponseDto, nullable: true })
    @IsOptional()
    @ValidateNested()
    @Type(() => NotificationReportResponseDto)
    report: NotificationReportResponseDto | null

    /** Null while unread. */
    @Expose()
    @ApiProperty({ type: Date, nullable: true })
    @IsOptional()
    @IsDate()
    readAt: Date | null

    @Expose()
    @IsDate()
    createdAt: Date
}
