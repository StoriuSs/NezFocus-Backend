import { ApiProperty } from '@nestjs/swagger'
import { Expose, Type } from 'class-transformer'
import { IsDate, IsIn, IsOptional, IsString, ValidateNested } from 'class-validator'
import { ReportActResponseDto } from './report-act.response.dto'
import { ReportMessageResponseDto } from './report-message.response.dto'
import { ReportNowResponseDto } from './report-now.response.dto'
import { ReportPersonResponseDto } from './report-person.response.dto'
import { ReportResolutionResponseDto } from './report-resolution.response.dto'
import { ReportResponseDto } from './report.response.dto'

/**
 * One reported thing as the Reports page shows it (C-51, D-112): the copy
 * (a message, or a profile's person and bio), its reports oldest first, what
 * became of it since, what the viewer may do to its person, and once
 * handled how. Never who reported it.
 */
export class ReportTargetResponseDto {
    @Expose()
    @IsString()
    id: string

    @Expose()
    @ApiProperty({ enum: ['message', 'profile'] })
    @IsIn(['message', 'profile'])
    kind: 'message' | 'profile'

    @Expose()
    @ApiProperty({ enum: ['open', 'dismissed', 'actioned'] })
    @IsIn(['open', 'dismissed', 'actioned'])
    status: 'open' | 'dismissed' | 'actioned'

    @Expose()
    @IsOptional()
    @IsString()
    channelId: string | null

    @Expose()
    @IsOptional()
    @IsString()
    messageId: string | null

    @Expose()
    @ValidateNested()
    @Type(() => ReportPersonResponseDto)
    person: ReportPersonResponseDto

    @Expose()
    @ApiProperty({ type: ReportMessageResponseDto, nullable: true })
    @IsOptional()
    @ValidateNested()
    @Type(() => ReportMessageResponseDto)
    message: ReportMessageResponseDto | null

    @Expose()
    @IsOptional()
    @IsString()
    bio: string | null

    @Expose()
    @ApiProperty({ type: [ReportResponseDto] })
    @ValidateNested({ each: true })
    @Type(() => ReportResponseDto)
    reports: ReportResponseDto[]

    @Expose()
    @ValidateNested()
    @Type(() => ReportNowResponseDto)
    now: ReportNowResponseDto

    @Expose()
    @ValidateNested()
    @Type(() => ReportActResponseDto)
    act: ReportActResponseDto

    @Expose()
    @ApiProperty({ type: ReportResolutionResponseDto, nullable: true })
    @IsOptional()
    @ValidateNested()
    @Type(() => ReportResolutionResponseDto)
    resolution: ReportResolutionResponseDto | null

    /** When it was first reported. */
    @Expose()
    @IsDate()
    createdAt: Date
}
