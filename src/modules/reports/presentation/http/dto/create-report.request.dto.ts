import { ApiProperty } from '@nestjs/swagger'
import { IsIn, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator'
import { ALL_REASONS, DESCRIPTION_MAX_LENGTH, ReportReason } from '../../../domain'

/**
 * A report (`POST /reports`, REQ-SAFE-01): a message by its id, or a
 * member's profile by the server and the person. Which reasons go with
 * which, and "other" needing a description, are the module's rules (422).
 */
export class CreateReportRequestDto {
    /** The message reported; or leave it out and name a profile. */
    @IsOptional()
    @IsUUID()
    messageId?: string

    /** A profile: the server it is reported in. */
    @ValidateIf((dto: CreateReportRequestDto) => !dto.messageId)
    @IsUUID()
    serverId?: string

    /** A profile: whose. */
    @ValidateIf((dto: CreateReportRequestDto) => !dto.messageId)
    @IsUUID()
    userId?: string

    @ApiProperty({ enum: ALL_REASONS })
    @IsIn(ALL_REASONS as ReportReason[])
    reason: ReportReason

    /** Up to 500 characters, required with "other" (trimmed). */
    @IsOptional()
    @IsString()
    @MaxLength(DESCRIPTION_MAX_LENGTH * 2)
    description?: string
}
