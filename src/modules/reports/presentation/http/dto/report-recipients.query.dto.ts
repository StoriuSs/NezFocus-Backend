import { IsOptional, IsUUID, ValidateIf } from 'class-validator'

/** `GET /reports/recipients` (D-113): the message, or the server and the person of a profile. */
export class ReportRecipientsQueryDto {
    @IsOptional()
    @IsUUID()
    messageId?: string

    @ValidateIf((dto: ReportRecipientsQueryDto) => !dto.messageId)
    @IsUUID()
    serverId?: string

    @ValidateIf((dto: ReportRecipientsQueryDto) => !dto.messageId)
    @IsUUID()
    userId?: string
}
