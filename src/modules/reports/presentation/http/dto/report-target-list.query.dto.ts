import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator'

/** The most pages a list goes to, as servers' lists. */
const MAX_PAGE = 10_000

/**
 * `GET /servers/{id}/report-targets` (D-260): `open`, 20 at a time after
 * the last one shown (`after`); or `resolved`, by page (10, 50 or 100, 50
 * when left out, C-40).
 */
export class ReportTargetListQueryDto {
    @ApiProperty({ enum: ['open', 'resolved'] })
    @IsIn(['open', 'resolved'])
    status: 'open' | 'resolved'

    /** open: the last target already shown. */
    @IsOptional()
    @IsUUID()
    after?: string

    /** resolved: the page, from 1. */
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(MAX_PAGE)
    page?: number

    @IsOptional()
    @Type(() => Number)
    @IsIn([10, 50, 100])
    limit?: number
}
