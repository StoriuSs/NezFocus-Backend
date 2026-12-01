import { ApiProperty } from '@nestjs/swagger'
import { Expose, Type } from 'class-transformer'
import { IsIn, ValidateNested } from 'class-validator'
import { ReportActionResponseDto } from './report-action.response.dto'

/** What a handling did (D-260): the Toast says it ("Đã xóa tin và tạm khóa Khánh 1 giờ"). */
export class ReportResolvedResponseDto {
    @Expose()
    @ApiProperty({ enum: ['dismissed', 'actioned'] })
    @IsIn(['dismissed', 'actioned'])
    status: 'dismissed' | 'actioned'

    @Expose()
    @ApiProperty({ type: [ReportActionResponseDto] })
    @ValidateNested({ each: true })
    @Type(() => ReportActionResponseDto)
    actions: ReportActionResponseDto[]
}
