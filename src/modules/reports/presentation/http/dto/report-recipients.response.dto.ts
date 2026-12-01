import { Expose } from 'class-transformer'
import { IsBoolean } from 'class-validator'

/** Whether anyone would receive the report (D-113); never who. */
export class ReportRecipientsResponseDto {
    @Expose()
    @IsBoolean()
    hasRecipient: boolean
}
