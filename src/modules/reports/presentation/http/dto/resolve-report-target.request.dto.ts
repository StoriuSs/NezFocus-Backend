import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { ArrayMaxSize, ArrayMinSize, IsArray, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator'
import { REASON_MAX_LENGTH } from '@/modules/servers'
import { ReportActionRequestDto } from './report-action.request.dto'

/**
 * `POST /report-targets/{id}/resolve` (D-260): "ignore" alone, or the
 * message deleted and / or one thing done to its person, in one go; the
 * reason their moderation item says (servers' rule: at most 512).
 */
export class ResolveReportTargetRequestDto {
    @ApiProperty({ type: [ReportActionRequestDto] })
    @IsArray()
    @ArrayMinSize(1)
    @ArrayMaxSize(2)
    @ValidateNested({ each: true })
    @Type(() => ReportActionRequestDto)
    actions: ReportActionRequestDto[]

    @IsOptional()
    @IsString()
    @MaxLength(REASON_MAX_LENGTH)
    reason?: string
}
