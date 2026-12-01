import { ApiProperty } from '@nestjs/swagger'
import { Expose, Type } from 'class-transformer'
import { IsDate, IsIn, IsOptional, ValidateNested } from 'class-validator'
import { ReportActionResponseDto } from './report-action.response.dto'
import { ReportPersonResponseDto } from './report-person.response.dto'

const VIA = ['report', 'channel', 'ban'] as const

/**
 * How a thing was handled (spec 04 › Hàng Đã xử lý, D-114): who, when,
 * where ("report": the Reports page; "channel": the message deleted in its
 * channel; "ban": with a ban's recent messages) and what.
 */
export class ReportResolutionResponseDto {
    /** Null: a ban's job from before who banned was kept, or an account gone. */
    @Expose()
    @ApiProperty({ type: ReportPersonResponseDto, nullable: true })
    @IsOptional()
    @ValidateNested()
    @Type(() => ReportPersonResponseDto)
    by: ReportPersonResponseDto | null

    @Expose()
    @IsDate()
    at: Date

    @Expose()
    @ApiProperty({ enum: VIA })
    @IsIn(VIA)
    via: (typeof VIA)[number]

    @Expose()
    @ApiProperty({ type: [ReportActionResponseDto] })
    @ValidateNested({ each: true })
    @Type(() => ReportActionResponseDto)
    actions: ReportActionResponseDto[]
}
