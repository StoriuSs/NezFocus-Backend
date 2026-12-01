import { ApiProperty } from '@nestjs/swagger'
import { Expose } from 'class-transformer'
import { IsIn, IsInt, IsOptional } from 'class-validator'

const TYPES = ['ignore', 'delete_message', 'timeout', 'kick', 'ban'] as const

/** One thing done with a reported thing: a timeout's length, a ban's days of messages deleted. */
export class ReportActionResponseDto {
    @Expose()
    @ApiProperty({ enum: TYPES })
    @IsIn(TYPES)
    type: (typeof TYPES)[number]

    @Expose()
    @IsOptional()
    @IsInt()
    seconds?: number

    @Expose()
    @IsOptional()
    @IsInt()
    deleteMessageDays?: number
}
