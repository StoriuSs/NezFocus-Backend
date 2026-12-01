import { ApiProperty } from '@nestjs/swagger'
import { Expose } from 'class-transformer'
import { IsIn, IsOptional, IsString } from 'class-validator'

const TARGETS = ['message', 'profile'] as const

/**
 * What a `report_reviewed` item says was reported, as when the item was made
 * (D-112, D-264): "Báo cáo của bạn về tin nhắn của Khánh đã được xem xét".
 */
export class NotificationReportResponseDto {
    @Expose()
    @ApiProperty({ enum: TARGETS })
    @IsIn(TARGETS)
    target: (typeof TARGETS)[number]

    /** The name the person showed when reported; null for an account deleted then. */
    @Expose()
    @IsOptional()
    @IsString()
    personName: string | null
}
