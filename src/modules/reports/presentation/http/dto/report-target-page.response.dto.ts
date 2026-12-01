import { ApiProperty } from '@nestjs/swagger'
import { Expose, Type } from 'class-transformer'
import { IsBoolean, IsInt, IsOptional, ValidateNested } from 'class-validator'
import { ReportTargetResponseDto } from './report-target.response.dto'

/** One list of a server's reports: open ones with `has_more`; handled ones with `total` for the pages (C-40). */
export class ReportTargetPageResponseDto {
    @Expose()
    @ApiProperty({ type: [ReportTargetResponseDto] })
    @ValidateNested({ each: true })
    @Type(() => ReportTargetResponseDto)
    items: ReportTargetResponseDto[]

    @Expose()
    @IsBoolean()
    hasMore: boolean

    /** How many handled things the viewer sees; null for the open list. */
    @Expose()
    @IsOptional()
    @IsInt()
    total: number | null
}
