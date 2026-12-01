import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsIn, IsInt, ValidateIf } from 'class-validator'
import { DELETE_MESSAGE_DAYS, TIMEOUT_SECONDS } from '@/modules/servers'

const TYPES = ['ignore', 'delete_message', 'timeout', 'kick', 'ban'] as const

/** One thing to do with a reported thing (D-260): `seconds` for a timeout, `delete_message_days` for a ban. */
export class ReportActionRequestDto {
    @ApiProperty({ enum: TYPES })
    @IsIn(TYPES)
    type: (typeof TYPES)[number]

    /** A timeout's length, one of servers' six (REQ-ROLE-04). */
    @ApiProperty({ enum: TIMEOUT_SECONDS, required: false })
    @ValidateIf((dto: ReportActionRequestDto) => dto.type === 'timeout')
    @Type(() => Number)
    @IsInt()
    @IsIn(TIMEOUT_SECONDS)
    seconds?: number

    /** A ban: delete the person's messages of the last 0, 1 or 7 days (D-181). */
    @ApiProperty({ enum: DELETE_MESSAGE_DAYS, required: false })
    @ValidateIf((dto: ReportActionRequestDto) => dto.type === 'ban')
    @Type(() => Number)
    @IsInt()
    @IsIn(DELETE_MESSAGE_DAYS)
    deleteMessageDays?: number
}
