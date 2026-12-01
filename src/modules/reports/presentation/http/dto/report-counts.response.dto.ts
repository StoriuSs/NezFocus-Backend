import { ApiProperty } from '@nestjs/swagger'
import { Expose, Type } from 'class-transformer'
import { ValidateNested } from 'class-validator'
import { ReportCountResponseDto } from './report-count.response.dto'

/** `GET /me/report-counts` (D-260): only the servers where one sees an open thing; none is 0 everywhere else. */
export class ReportCountsResponseDto {
    @Expose()
    @ApiProperty({ type: [ReportCountResponseDto] })
    @ValidateNested({ each: true })
    @Type(() => ReportCountResponseDto)
    items: ReportCountResponseDto[]
}
