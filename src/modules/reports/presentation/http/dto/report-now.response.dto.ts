import { ApiProperty } from '@nestjs/swagger'
import { Expose } from 'class-transformer'
import { IsBoolean, IsDate, IsIn, IsOptional, IsString } from 'class-validator'

const MESSAGE_STATES = ['present', 'edited', 'deleted'] as const
const MEMBER_STATES = ['present', 'timed_out', 'left', 'deleted'] as const

/** What became of the thing and its person since it was reported (spec 04 S-SET-08, REPORT-EDGE). */
export class ReportNowResponseDto {
    /** A message: still there, edited, or deleted; null for a profile. */
    @Expose()
    @ApiProperty({ enum: MESSAGE_STATES, nullable: true })
    @IsOptional()
    @IsIn(MESSAGE_STATES)
    message: (typeof MESSAGE_STATES)[number] | null

    @Expose()
    @ApiProperty({ enum: MEMBER_STATES })
    @IsIn(MEMBER_STATES)
    member: (typeof MEMBER_STATES)[number]

    @Expose()
    @ApiProperty({ type: Date, nullable: true })
    @IsOptional()
    @IsDate()
    timeoutUntil: Date | null

    @Expose()
    @IsBoolean()
    profileChanged: boolean

    /** Their name now; null once deleted. */
    @Expose()
    @IsOptional()
    @IsString()
    displayName: string | null
}
