import { ApiProperty } from '@nestjs/swagger'
import { Expose } from 'class-transformer'
import { IsDate, IsIn, IsOptional, IsString } from 'class-validator'
import { ALL_REASONS, ReportReason } from '../../../domain'

/** One report of a thing: why, and when. Never who (REQ-SAFE-01). */
export class ReportResponseDto {
    @Expose()
    @IsString()
    id: string

    @Expose()
    @ApiProperty({ enum: ALL_REASONS })
    @IsIn(ALL_REASONS as ReportReason[])
    reason: ReportReason

    @Expose()
    @IsOptional()
    @IsString()
    description: string | null

    @Expose()
    @IsDate()
    createdAt: Date
}
