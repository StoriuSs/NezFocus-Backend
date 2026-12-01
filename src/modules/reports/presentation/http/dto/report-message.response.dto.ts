import { ApiProperty } from '@nestjs/swagger'
import { Expose, Type } from 'class-transformer'
import { IsDate, IsOptional, IsString, ValidateNested } from 'class-validator'
import { ReportFileResponseDto } from './report-file.response.dto'
import { ReportMentionedUserResponseDto } from './report-mentioned-user.response.dto'

/** A reported message as it was (REQ-SAFE-01): its text with its <@id> tokens, the people they name, its files. */
export class ReportMessageResponseDto {
    @Expose()
    @IsString()
    content: string

    @Expose()
    @ApiProperty({ type: [ReportMentionedUserResponseDto] })
    @ValidateNested({ each: true })
    @Type(() => ReportMentionedUserResponseDto)
    mentionUsers: ReportMentionedUserResponseDto[]

    @Expose()
    @ApiProperty({ type: [ReportFileResponseDto] })
    @ValidateNested({ each: true })
    @Type(() => ReportFileResponseDto)
    files: ReportFileResponseDto[]

    @Expose()
    @IsDate()
    createdAt: Date

    @Expose()
    @ApiProperty({ type: Date, nullable: true })
    @IsOptional()
    @IsDate()
    editedAt: Date | null
}
